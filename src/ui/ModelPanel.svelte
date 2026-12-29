<script lang="ts">
    import { onMount, tick, untrack } from "svelte";
    import { isEnglish, noun, t, tf } from "@/i18n";
    import { legalizeModel } from "@/model/drawio/avoidance";
    import { CLASS_GEOM, computeClassLayout } from "@/model/drawio/classLayout";
    import type { PackageDragPins } from "@/model/drawio/packageDrag";
    import { findFreeSpot, innermostPackageAt } from "@/model/drawio/placement";
    import { removeRoutePoint } from "@/model/drawio/routeEdit";
    import {
        classGroupStartFromModel,
        commitClassGroupMove,
        commitUcGroupMove,
        ucGroupStartFromModel
    } from "@/model/drawio/groupMove";
    import { quickCreateLinkedClassifier } from "@/model/drawio/quickCreate";
    import { checkExportGate } from "@/model/drawio/classExport";
    import { exportIssueTarget, exportProjectDiagram, type ProjectExportResult } from "@/model/drawio/projectExport";
    import { legalizeUseCase } from "@/model/drawio/useCaseAvoidance";
    import { UC_GEOM, computeUseCaseLayout, ucUseCaseBox } from "@/model/drawio/useCaseLayout";
    import { computeSequenceLayout } from "@/model/drawio/sequenceLayout";
    import {
        initialUpdateState,
        truncateUpdateReason,
        type PluginUpdateController,
        type PluginUpdateState
    } from "@/model/pluginUpdate";
    import {
        addClassifier,
        addMemberLines,
        addNote,
        addPackage,
        addRelation,
        classifierDeleteImpact,
        clearLayoutOverrides,
        commitRelationManualRoute,
        commitRelationRoutePointDeletion,
        contextPackageId,
        deleteClassifier,
        deleteNote,
        deletePackage,
        deleteRelation,
        duplicateClassifier,
        findClassifier,
        moveClassifier,
        noteDeleteImpact,
        packageStats,
        setClassifierLayoutOverride,
        setNoteLayoutOverride,
        setPackageLayoutOverride,
        updateNote,
        updateRelation,
        type RelationResult,
        setRelationLineStyle,
        type SetRelationLineStyleResult,
        type Selection
    } from "@/model/uml/operations";
    import type { NoteLayoutOverride } from "@/model/uml/types";
    import { createSampleProjectModel, createFullSampleModel } from "@/model/uml/sample";
    import { hasSequenceContent, seqMessageLabelText, seqParticipantDisplayName } from "@/model/uml/sequence";
    import {
        addSeqMessage,
        addSeqNote,
        addSeqParticipant,
        addSequenceDiagram,
        deleteSeqDiagram,
        deleteSeqMessage,
        deleteSeqNote,
        deleteSeqParticipant,
        findSeqDiagram,
        findSeqMessage,
        findSeqNote,
        findSeqParticipant,
        moveSeqMessageTo,
        moveSeqParticipantTo,
        seqParticipantImpact,
        setSeqParticipantLifeline
    } from "@/model/uml/sequenceOperations";
    import { isProjectEmpty, mergeSampleModel, type SampleMergeSummary } from "@/model/uml/sampleMerge";
    import type { SequenceDiagram } from "@/model/uml/types";
    import {
        formatClassMultiDelete,
        formatUcMultiDelete,
        performClassMultiDelete,
        performUcMultiDelete,
        planClassMultiDelete,
        planUcMultiDelete
    } from "@/model/uml/batchDelete";
    import {
        classMultiItemOf,
        syncMultiSelection,
        toggleMultiSelection,
        ucMultiItemOf,
        type ClassMultiItem,
        type SeqMultiItem,
        type UcMultiItem
    } from "@/model/uml/multiSelection";
    import {
        findDuplicateUseCaseRelation,
        hasUseCaseContent,
        useCaseCounts,
        useCaseDisplayName,
        useCaseKindsFor,
        useCaseLinkError,
        useCaseNodeKind,
        type UseCaseNodeKind
    } from "@/model/uml/useCase";
    import {
        addActor,
        addBoundary,
        addUseCase,
        addUseCaseRelation,
        boundaryUseCaseCount,
        clearUseCaseLayout,
        deleteActor,
        deleteBoundary,
        deleteUseCase,
        deleteUseCaseRelation,
        duplicateActor,
        duplicateUseCase,
        findActor,
        findBoundary,
        findUseCase,
        findUseCaseRelation,
        getUseCaseBoundaryLayoutOverride,
        getUseCaseLayoutOverride,
        setActorName,
        setBoundaryName,
        setUseCaseBoundary,
        setUseCaseBoundaryLayoutOverride,
        setUseCaseLayoutOverride,
        setUseCaseName,
        setUseCaseRelationKind,
        useCaseRelationCountForNode
    } from "@/model/uml/useCaseOperations";
    import {
        LIMITS,
        MAX_NOTES,
        createEmptyModel,
        type Classifier,
        type ClassifierLayoutOverride,
        type MemberLine,
        type Model,
        type Note,
        type NoteTargetKind,
        type PackageLayoutOverride,
        type RelationKind,
        type RoutePoint,
        type UseCaseRelationKind
    } from "@/model/uml/types";
    import {
        allowedRelationKinds,
        duplicateRelationMessage,
        findDuplicateRelation,
        relationEndpointError,
        type ValidationIssue
    } from "@/model/uml/validate";
    import { consumeExportRequest, subscribeExportRequest } from "@/stores/exportBus";
    import {
        dispatchLineStyleCommand,
        notifyUmlPanelFocus,
        registerUmlCommands,
        type LineStyleCommandStyle,
        type UmlCommandController
    } from "@/ui/commandBus";
    import type { ModelStore } from "@/stores/modelStore";
    import ClassifierForm from "@/ui/ClassifierForm.svelte";
    import ClassPreview from "@/ui/ClassPreview.svelte";
    import ConfirmDialog from "@/ui/ConfirmDialog.svelte";
    import ExportDialog from "@/ui/ExportDialog.svelte";
    import HelpDialog from "@/ui/HelpDialog.svelte";
    import ModelInfoForm from "@/ui/ModelInfoForm.svelte";
    import ModelTree from "@/ui/ModelTree.svelte";
    import NoteForm from "@/ui/NoteForm.svelte";
    import PackageForm from "@/ui/PackageForm.svelte";
    import ProjectSwitcher from "@/ui/ProjectSwitcher.svelte";
    import RelationForm from "@/ui/RelationForm.svelte";
    import UpdateNoticeButton from "@/ui/UpdateNoticeButton.svelte";
    import UseCaseCanvas, { type UcBoundaryCommit, type UcLinkCreated, type UcMoveCommit } from "@/ui/UseCaseCanvas.svelte";
    import UseCaseForms from "@/ui/UseCaseForms.svelte";
    import SequencePreview from "@/ui/SequencePreview.svelte";
    import SequenceForms from "@/ui/SequenceForms.svelte";
    import {
        actorTreeName,
        boundaryTreeName,
        classifierChipName,
        classifierTreeName,
        packageTreeName,
        relShort,
        seqDiagramTreeName,
        shortKindLabel,
        ucNodeTreeName,
        ucRelShort,
        useCaseTreeName,
        type SeqSelection,
        type UcSelection
    } from "@/ui/display";
    import {
        appendAvoidSuffix,
        avoidNamesText,
        avoidSuffixText,
        avoidToastText,
        AVOID_LOAD_TOAST_DELAY_MS,
        AVOID_LOAD_TOAST_MS,
        type AvoidCommit,
        type EditActive,
        type EditOutcome
    } from "@/ui/avoid";
    import { localizeNotice, localizeReason } from "@/ui/reasonI18n";
    import { formatMergeToast } from "@/ui/mergeToast";
    import { copyTextToClipboard, saveBlobFile, type SaveDeps } from "@/ui/saveFile";
    import { ZOOM_MAX, ZOOM_MIN, clampZoom, clientToViewPoint, fitZoom, stepZoom, wheelZoom, zoomPercent } from "@/ui/zoom";

    let {
        store,
        saveDeps,
        now,
        update
    }: {
        store: ModelStore;
        lang?: string;
        /** Test seams for the save channel (Electron anchor download / browser picker). */
        saveDeps?: SaveDeps;
        /** Injectable clock for the mxfile@modified timestamp (tests). */
        now?: () => Date;
        /**
         * v1.13 §22.4: optional bazaar update controller created by the plugin
         * entry. Existing panel tests do not pass it → no check, no pill.
         */
        update?: PluginUpdateController;
    } = $props();

    let storeState = $derived($store);
    const model = $derived(storeState.file.model);
    const english = isEnglish();

    let selection = $state<Selection | null>(null);
    /** v1.10 §20.2: active diagram — pure view state, never persisted. v1.17 §25.2 (0.12.0): three views. */
    let activeDiagram = $state<"class" | "usecase" | "sequence">("class");
    /** v1.10 §20.2: use case diagram selection (kept independently of the class selection). */
    let ucSelection = $state<UcSelection | null>(null);
    /** v1.17 §25.2 A1 (0.12.0): sequence diagram selection + active diagram id (pure view state). */
    let seqSelection = $state<SeqSelection | null>(null);
    let activeSeqId = $state<string | null>(null);
    let seqFormRef: any = $state();
    /** Focus target requested after creating a sequence object (consumed once the form mounts). */
    let seqFocusTarget = $state<"diagram" | "participant" | "message" | "note" | null>(null);
    /**
     * 0.10.0 §23.2.1: multi-select sets (ordered by click time; the last entry is the primary
     * selection). One set per diagram, independent (switching diagrams keeps both). Relations never
     * take part. Any plain single-select path that changes the primary invalidates the set.
     */
    let multiSelection = $state<ClassMultiItem[] | null>(null);
    let ucMultiSelection = $state<UcMultiItem[] | null>(null);
    /** 0.15.0 §28.5 (AC-540): sequence multi-selection set (marquee only; ≥ 2, last = primary). */
    let seqMultiSelection = $state<SeqMultiItem[] | null>(null);
    const activeClassMulti = $derived(syncMultiSelection(multiSelection, selection));
    const activeUcMulti = $derived(syncMultiSelection(ucMultiSelection, ucSelection));
    const activeSeqMulti = $derived(syncMultiSelection(seqMultiSelection, seqSelection));
    const multiActiveCount = $derived(
        activeDiagram === "usecase"
            ? (activeUcMulti?.length ?? 0)
            : activeDiagram === "class"
              ? (activeClassMulti?.length ?? 0)
              : activeDiagram === "sequence"
                ? (activeSeqMulti?.length ?? 0)
                : 0
    );
    /** 0.15.0 §28.5 (AC-540): multi hint text by diagram — sequence uses its own copy. */
    const multiHintText = $derived(
        activeDiagram === "sequence" ? tf("multiSelectedHintSeq", { n: multiActiveCount }) : tf("multiSelectedHint", { n: multiActiveCount })
    );
    /** True while the use case canvas has an active drag (pointer moved ≥ 5px) — Esc / Delete guards. */
    let ucDragging = $state(false);
    let ucCanvasRef: any = $state();
    /**
     * 0.13.0 §26.3 / AC-497: sequence canvas transient state = drag ‖ draft ‖ chain (three-state
     * `seqDragging` reported by SequencePreview via onDraggingChange). Gates Esc / Delete / F2 /
     * undo-redo / `interactive`.
     */
    let seqDragging = $state(false);
    let seqCanvasRef: any = $state();
    let confirmState = $state<{ title: string; lines: string[]; confirmLabel?: string; onConfirm: () => void } | null>(null);
    let exportState = $state<ProjectExportResult | null>(null);
    let exportError = $state("");
    let exportBusy = $state(false);
    let helpOpen = $state(false);
    let noticeDismissed = $state(false);
    let toastMsg = $state("");
    let toastTimer: ReturnType<typeof setTimeout> | null = null;
    /** v1.13 §22.4: update pill state (stays idle without an `update` controller → renders nothing). */
    let updateState = $state<PluginUpdateState>(initialUpdateState(""));
    /** Pending deferred success-notice check (kernel reload race, or old instance still alive). */
    let updateSuccessTimer: ReturnType<typeof setTimeout> | null = null;
    /** v1.8 §17.9: deferred toast for a project legalised on load (shown shortly after the panel appears). */
    let loadAvoidTimer: ReturnType<typeof setTimeout> | null = null;
    let packageForm: any = $state();
    let classifierForm: any = $state();
    let ucFormRef: any = $state();
    let switcher: any = $state();
    /** Pure view state: canvas zoom (default 100%), never written to the model or exported. */
    let zoom = $state(1);
    let scrollEl: HTMLDivElement | undefined = $state();
    let lastWheelAt = 0;
    /** v1.6 §12 (0.4.0): canvas fullscreen — pure view state, never persisted. */
    let canvasFs = $state(false);
    let systemFs = $state(false);
    /** v1.8 §16 (0.5.0): non-fullscreen left / right pane hide — pure view state, never persisted. */
    let leftHidden = $state(false);
    let rightHidden = $state(false);
    let panelEl: HTMLDivElement | undefined = $state();
    let canvasDragging = $state(false);
    let scrollRestoreRaf: number | null = null;
    /**
     * 0.14.0 §27.7 (AC-505 / AC-513 / AC-521): measured canvas area = scrollEl.clientWidth / clientHeight
     * (content box, scrollbars excluded). Measured on mount, on window resize and by a ResizeObserver on
     * scrollEl (canvas fullscreen, pane hide, system fullscreen, window / host-tab resize). Passed to
     * UseCaseCanvas / SequencePreview as areaW / areaH so each canvas sizes its white paper with
     * computePaper(). Pure view state; jsdom / unmeasured stays { w: 0, h: 0 } → bare layout.
     */
    let canvasArea = $state({ w: 0, h: 0 });
    let canvasAreaObserver: ResizeObserver | null = null;

    function measureCanvasArea(): void {
        if (!scrollEl) {
            return;
        }
        const w = scrollEl.clientWidth || 0;
        const h = scrollEl.clientHeight || 0;
        if (w === canvasArea.w && h === canvasArea.h) {
            return;
        }
        canvasArea = { w, h };
    }

    // ---- v0.2.0 §10.1 / §10.2: double-click on blank canvas → create menu (class / interface / package) ----
    interface CreateMenuState {
        /** Pointer position at the second click (viewport client coordinates). */
        clientX: number;
        clientY: number;
        /** Double-click point in view / page coordinates (already ÷ zoom). */
        vx: number;
        vy: number;
        /** Class view: innermost package under the double-click point (null = unassigned / top level). */
        pkgId: string | null;
        /** v1.10 §20.5.4: which diagram's create menu is open. */
        view: "class" | "usecase";
        /** Use case view: system boundary under the double-click point (null = outside / unassigned). */
        boundaryId: string | null;
    }
    let createMenu = $state<CreateMenuState | null>(null);
    let createMenuEl = $state<HTMLDivElement | undefined>();
    let createMenuSize = $state({ w: 0, h: 0 });
    // ---- 0.10.0 §23.3.1 (B2): 「＋」 link drag released on blank canvas → quick-create menu ----
    interface QuickMenuState {
        sourceId: string;
        clientX: number;
        clientY: number;
        /** Release point in page coordinates of the fresh layout. */
        vx: number;
        vy: number;
        /** Innermost package under the release point (null = top level). */
        pkgId: string | null;
    }
    let quickMenu = $state<QuickMenuState | null>(null);

    // ---- 0.11.0 §24.2.5 (AC-393): panel focus tracking for the Ctrl+Z / redo shortcuts ----
    // True while the most recent pointerdown / focusin landed inside this panel; shortcuts stay
    // silent after the user clicked SiYuan's dock / other chrome (no key stealing).
    let panelFocused = $state(false);
    /** 0.13.0 fix (#154, F1): true while a gated undo / redo key is held down (repeats stay swallowed until keyup). */
    let gatedUndoHeld = false;

    function onWindowKeyup(event: KeyboardEvent): void {
        const key = event.key.toLowerCase();
        if (key === "z" || key === "y" || !(event.ctrlKey || event.metaKey)) {
            gatedUndoHeld = false;
        }
    }
    /**
     * 0.13.0 fix (#155, F3 / B): when a canvas drag / sequence transient state takes the keyboard,
     * drop focus from any focused panel input (except the sequence draft editor, which owns the
     * keyboard itself). Canvas pointerdown calls preventDefault(), so without this the input the
     * user just typed into (e.g. #uml-model-name) keeps focus during the drag and native text
     * editing / undo would still receive keys. Point-select and the draft editor's own focus are
     * untouched.
     */
    function releasePanelInputFocus(): void {
        const active = document.activeElement as (HTMLElement & { closest?: (selector: string) => Element | null }) | null;
        if (!active || panelEl === undefined || !panelEl.contains(active) || !isEditableTarget(active)) {
            return;
        }
        if (typeof active.closest === "function" && active.closest('[data-testid="seq-draft-editor"]') !== null) {
            return;
        }
        active.blur();
    }
    function markPanelFocus(target: EventTarget | null): void {
        const ok = target instanceof Node && panelEl !== undefined && panelEl.contains(target);
        panelFocused = ok;
        if (ok) {
            notifyUmlPanelFocus(umlCommands);
        }
    }

    function onWindowPointerDown(event: PointerEvent): void {
        markPanelFocus(event.target);
    }

    function onWindowFocusIn(event: FocusEvent): void {
        markPanelFocus(event.target);
    }

    /** §24.2.2 ⑧ (AC-388): leaving any input closes the typed-input coalesce group. */
    function onPanelFocusOut(event: FocusEvent): void {
        const el = event.target as HTMLElement | null;
        if (el && panelEl !== undefined && panelEl.contains(el) && isEditableTarget(el)) {
            store.endCoalesce();
        }
    }

    // ---- 0.11.0 §24.2 (AC-379 / AC-395): undo / redo with selection restore + toast ----
    interface UndoViewSnapshot {
        selection: Selection | null;
        multiSelection: ClassMultiItem[] | null;
        ucSelection: UcSelection | null;
        ucMultiSelection: UcMultiItem[] | null;
        /** v1.17 §25.8 / AC-430: sequence selection + active diagram id. */
        seqSelection: SeqSelection | null;
        activeSeqId: string | null;
        /** 0.15.0 §28.5 (AC-545): sequence multi-selection view snapshot. */
        seqMultiSelection: SeqMultiItem[] | null;
    }

    const undoViewHooks = {
        get: (): UndoViewSnapshot => ({ selection, multiSelection, ucSelection, ucMultiSelection, seqSelection, activeSeqId, seqMultiSelection }),
        set: (view: unknown): void => restoreUndoView(view)
    };

    /** v1.17 §25.5 / AC-430: sequence single-select stays only when the object still exists in its diagram. */
    function validSeqSelection(sel: SeqSelection | null, diagramId: string | null): SeqSelection | null {
        if (!sel) {
            return null;
        }
        const diagram = findSeqDiagram(model, sel.type === "seqDiagram" ? sel.id : diagramId);
        if (!diagram) {
            return null;
        }
        if (sel.type === "seqDiagram") {
            return sel;
        }
        if (sel.type === "seqParticipant") {
            return findSeqParticipant(diagram, sel.id) ? sel : null;
        }
        if (sel.type === "seqMessage") {
            return findSeqMessage(diagram, sel.id) ? sel : null;
        }
        return findSeqNote(diagram, sel.id) ? sel : null;
    }

    /** Fallback active diagram id: first diagram that exists, else null (AC-430). */
    function fallbackActiveSeqId(): string | null {
        return model.sequence && model.sequence.length > 0 ? model.sequence[0].id : null;
    }

    /** Single-select stays only when the referenced object still exists (AC-395); missing → null. */
    function validSelection(sel: Selection | null): Selection | null {
        if (!sel) {
            return null;
        }
        if (sel.type === "package") {
            return model.packages.some((item) => item.id === sel.id) ? sel : null;
        }
        if (sel.type === "classifier") {
            return model.classifiers.some((item) => item.id === sel.id) ? sel : null;
        }
        if (sel.type === "relation") {
            return model.relations.some((item) => item.id === sel.id) ? sel : null;
        }
        return (model.notes ?? []).some((item) => item.id === sel.id) ? sel : null;
    }

    function restoreUndoView(raw: unknown): void {
        if (!raw || typeof raw !== "object") {
            return;
        }
        const view = raw as Partial<UndoViewSnapshot>;
        const sel = validSelection(view.selection ?? null);
        const multi = (view.multiSelection ?? null) as ClassMultiItem[] | null;
        const ucSel = view.ucSelection ?? null;
        const ucMulti = (view.ucMultiSelection ?? null) as UcMultiItem[] | null;
        selection = sel;
        multiSelection = multi ? multi.filter((item) => classifierStillExists(item)) : null;
        if (multiSelection !== null && multiSelection.length === 0) {
            multiSelection = null;
        }
        ucSelection = ucSel;
        ucMultiSelection = ucMulti ? ucMulti.filter((item) => ucItemStillExists(item)) : null;
        if (ucMultiSelection !== null && ucMultiSelection.length === 0) {
            ucMultiSelection = null;
        }
        // v1.17 §25.8 / AC-430 (0.12.0): sequence selection + active diagram id. A missing diagram
        // falls back to the first surviving one (or null); an object that no longer exists (in its
        // owning diagram) clears the selection; a surviving object keeps / points the active diagram.
        const restoredSeqId = view.activeSeqId ?? null;
        let seqId = restoredSeqId !== null && findSeqDiagram(model, restoredSeqId) ? restoredSeqId : fallbackActiveSeqId();
        const rawSeqSel = view.seqSelection ?? null;
        let nextSeqSel: SeqSelection | null = null;
        if (rawSeqSel) {
            if (rawSeqSel.type === "seqDiagram") {
                nextSeqSel = findSeqDiagram(model, rawSeqSel.id) ? rawSeqSel : null;
            } else {
                const ownerOf = (id: string | null) => (id !== null && validSeqSelection(rawSeqSel, id) !== null ? id : null);
                const owner = ownerOf(seqId) ?? (model.sequence ?? []).find((diagram) => validSeqSelection(rawSeqSel, diagram.id) !== null)?.id ?? null;
                nextSeqSel = owner !== null ? rawSeqSel : null;
                if (owner !== null) {
                    seqId = owner;
                }
            }
        }
        activeSeqId = seqId;
        seqSelection = nextSeqSel;
        // 0.15.0 §28.5 (AC-545): sequence multi set restored by existence (dropped items filtered out;
        // an empty list becomes null; < 2 entries are ignored by syncMultiSelection).
        const rawSeqMulti = (view.seqMultiSelection ?? null) as SeqMultiItem[] | null;
        seqMultiSelection = rawSeqMulti ? rawSeqMulti.filter((item) => seqMultiItemStillExists(item)) : null;
        if (seqMultiSelection !== null && seqMultiSelection.length === 0) {
            seqMultiSelection = null;
        }
    }

    /** 0.15.0 §28.5: a sequence multi item survives while its object exists in some diagram. */
    function seqMultiItemStillExists(item: SeqMultiItem): boolean {
        const diagrams = model.sequence ?? [];
        return diagrams.some((diagram) => {
            if (item.type === "seqParticipant") {
                return findSeqParticipant(diagram, item.id) !== undefined;
            }
            if (item.type === "seqMessage") {
                return findSeqMessage(diagram, item.id) !== undefined;
            }
            return findSeqNote(diagram, item.id) !== undefined;
        });
    }

    function classifierStillExists(item: ClassMultiItem): boolean {
        if (item.type === "package") {
            return model.packages.some((p) => p.id === item.id);
        }
        if (item.type === "note") {
            return (model.notes ?? []).some((n) => n.id === item.id);
        }
        return model.classifiers.some((c) => c.id === item.id);
    }

    function ucItemStillExists(item: UcMultiItem): boolean {
        const uc = model.useCase;
        if (!uc) {
            return false;
        }
        if (item.type === "actor") {
            return uc.actors.some((a) => a.id === item.id);
        }
        if (item.type === "boundary") {
            return uc.boundaries.some((b) => b.id === item.id);
        }
        return uc.useCases.some((u) => u.id === item.id);
    }

    function runUndo(): boolean {
        if (!store.undo()) {
            return false;
        }
        showToast(t("toastUndo"), 1800);
        return true;
    }

    function runRedo(): boolean {
        if (!store.redo()) {
            return false;
        }
        showToast(t("toastRedo"), 1800);
        return true;
    }

    // ---- 0.11.0 §24.5 (AC-412–AC-414):「连线样式」command controller ----
    const umlCommands: UmlCommandController = {
        canRunLineStyle: (): boolean => lineStyleCommandReady(),
        setLineStyle: (style: LineStyleCommandStyle): boolean => runLineStyleCommand(style)
    };

    /** Guard matrix of §24.5.2 (AC-413): silent no-op unless the class diagram has one relation selected. */
    function lineStyleCommandReady(): boolean {
        if (activeDiagram !== "class") {
            return false;
        }
        if (renameUi || memberUi || noteUi) {
            return false;
        }
        if (confirmState || exportState || helpOpen || createMenu || kindMenu || quickMenu || notePick || canvasDragging || ucDragging || seqDragging) {
            return false;
        }
        if (switcher?.isOpen?.() === true) {
            return false;
        }
        if (activeClassMulti !== null && activeClassMulti.length >= 2) {
            return false;
        }
        if (activeUcMulti !== null && activeUcMulti.length >= 2) {
            return false;
        }
        if (isEditableTarget(document.activeElement)) {
            return false;
        }
        const sel = selection;
        if (!sel || sel.type !== "relation") {
            return false;
        }
        return model.relations.some((item) => item.id === sel.id);
    }

    function lineStyleCommandLabel(style: LineStyleCommandStyle): string {
        if (style === "straight") {
            return t("lineStyleStraight");
        }
        if (style === "bend") {
            return t("lineStyleBend");
        }
        return t("lineStyleAuto");
    }

    /** Same effect as the right-panel「连线样式」select (§24.5.2); toast only on a real change. */
    function runLineStyleCommand(style: LineStyleCommandStyle): boolean {
        const sel = selection;
        if (!sel || sel.type !== "relation") {
            return false;
        }
        const relationId = sel.id;
        const box: { res?: SetRelationLineStyleResult } = {};
        store.update((m) => {
            box.res = setRelationLineStyle(m, relationId, style);
        });
        const res = box.res;
        if (!res || !res.ok) {
            return false;
        }
        if (!res.changed) {
            return true; // already in that style: no action, no toast (AC-412)
        }
        if (res.clearedPoints > 0) {
            const styleLabel = style === "straight" ? t("lineStyleStraight") : t("lineStyleAuto");
            showToast(tf("toastLineStyleRouteCleared", { style: styleLabel, n: res.clearedPoints }));
        } else {
            showToast(tf("toastLineStyleSet", { style: lineStyleCommandLabel(style) }));
        }
        return true;
    }
    let quickMenuEl = $state<HTMLDivElement | undefined>();
    let quickMenuSize = $state({ w: 0, h: 0 });
    let lastBlankDown = { t: 0, x: 0, y: 0 };
    let lastNameDown = { t: 0, x: 0, y: 0, key: "" };
    let lastMemberDown = { t: 0, x: 0, y: 0, key: "" };
    let lastNoteDown = { t: 0, x: 0, y: 0, id: "" };
    /** v1.7 §14.3: double-click on a route point handle (key = `${relationId}:${index}`) → delete that waypoint. */
    let lastRoutePointDown = { t: 0, x: 0, y: 0, key: "" };
    /** v1.9 §18 (0.6.0): double-click on a relation line ([data-edge]) → relation-kind picker. */
    let lastEdgeDown = { t: 0, x: 0, y: 0, id: "" };

    // ---- v1.9 §18 (0.6.0): double-click a relation line → switch relation kind picker ----
    interface KindMenuOption {
        kind: RelationKind | UseCaseRelationKind;
        current: boolean;
        /** Another relation with the same kind and direction already exists → greyed out, not clickable. */
        duplicate: boolean;
    }
    interface KindMenuState {
        /** v1.10 §20.7: the picker is shared by class relations and use case relations. */
        domain: "class" | "usecase";
        relationId: string;
        /** Tree display names of the two endpoints (title second line + aria-label). */
        fromName: string;
        toName: string;
        /** Pointer position at the second click (viewport client coordinates). */
        clientX: number;
        clientY: number;
        /** Snapshot of the legal kinds + duplicate state at open time (defensive re-validation happens on pick). */
        options: KindMenuOption[];
    }
    let kindMenu = $state<KindMenuState | null>(null);
    let kindMenuEl = $state<HTMLDivElement | undefined>();
    let kindMenuSize = $state({ w: 0, h: 0 });
    /** v0.9.0 §22.3.4 (B3): transient click-to-attach note pick state — never written to the model or project. */
    let notePick = $state(false);
    /** v0.9.0 §22.3.5 (B4): MAX_NOTES reached — the three「＋ 添加备注」menu entries grey out like the right-panel button. */
    const notesFull = $derived((model.notes ?? []).length >= MAX_NOTES);
    const kindMenuPos = $derived.by(() => {
        if (!kindMenu) {
            return { left: 0, top: 0 };
        }
        const mw = kindMenuSize.w > 0 ? kindMenuSize.w : 236;
        const mh = kindMenuSize.h > 0 ? kindMenuSize.h : 240;
        const vw = typeof window !== "undefined" ? window.innerWidth : 1024;
        const vh = typeof window !== "undefined" ? window.innerHeight : 768;
        return {
            left: Math.min(Math.max(6, kindMenu.clientX + 2), Math.max(6, vw - mw - 6)),
            top: Math.min(Math.max(6, kindMenu.clientY + 2), Math.max(6, vh - mh - 6))
        };
    });

    // ---- v1.5 §11.4: inline note edit overlay (#inline-note) ----
    interface NoteUiState {
        id: string;
        /** Stored text when the editor opened; unchanged input (trim-equal) closes without a write. */
        original: string;
    }
    let noteUi = $state<NoteUiState | null>(null);
    let noteError = $state(false);
    let noteInputEl = $state<HTMLInputElement | undefined>();
    let noteWrapEl = $state<HTMLDivElement | undefined>();
    /** Note id that should receive focus + select-all when its NoteForm mounts (freshly added note). */
    let noteFocusId = $state<string | null>(null);
    const NOTE_MAX = LIMITS.noteText;

    // ---- v0.2.0 §10.9: inline rename overlay (#inline-rename) ----
    type InlineRenameType = "node" | "pkg";
    interface RenameUiState {
        type: InlineRenameType;
        id: string;
        /** Stored name when the editor opened; unchanged input (trim-equal) closes without a write. */
        original: string;
    }
    let renameUi = $state<RenameUiState | null>(null);
    let renameError = $state(false);
    let renameInputEl = $state<HTMLInputElement | undefined>();
    let renameWrapEl = $state<HTMLDivElement | undefined>();

    // ---- v0.2.0 §10.11: inline member add overlay (#inline-member) ----
    type InlineMemberList = "attributes" | "methods";
    interface MemberUiState {
        nodeId: string;
        list: InlineMemberList;
        /** Lines already committed with Enter during this editing session (draft, not in the store yet). */
        committed: string[];
    }
    let memberUi = $state<MemberUiState | null>(null);
    let memberInputEl = $state<HTMLInputElement | undefined>();
    const RENAME_MAX = 40;

    const createMenuPos = $derived.by(() => {
        if (!createMenu) {
            return { left: 0, top: 0 };
        }
        const mw = createMenuSize.w > 0 ? createMenuSize.w : 168;
        const mh = createMenuSize.h > 0 ? createMenuSize.h : 156;
        const vw = typeof window !== "undefined" ? window.innerWidth : 1024;
        const vh = typeof window !== "undefined" ? window.innerHeight : 768;
        return {
            left: Math.min(Math.max(6, createMenu.clientX + 2), Math.max(6, vw - mw - 6)),
            top: Math.min(Math.max(6, createMenu.clientY + 2), Math.max(6, vh - mh - 6))
        };
    });

    const quickMenuPos = $derived.by(() => {
        if (!quickMenu) {
            return { left: 0, top: 0 };
        }
        const mw = quickMenuSize.w > 0 ? quickMenuSize.w : 190;
        const mh = quickMenuSize.h > 0 ? quickMenuSize.h : 130;
        const vw = typeof window !== "undefined" ? window.innerWidth : 1024;
        const vh = typeof window !== "undefined" ? window.innerHeight : 768;
        return {
            left: Math.min(Math.max(6, quickMenu.clientX + 2), Math.max(6, vw - mw - 6)),
            top: Math.min(Math.max(6, quickMenu.clientY + 2), Math.max(6, vh - mh - 6))
        };
    });

    const selectedPackage = $derived(selection?.type === "package" ? model.packages.find((item) => item.id === selection?.id) ?? null : null);
    const selectedClassifier = $derived(
        selection?.type === "classifier" ? model.classifiers.find((item) => item.id === selection?.id) ?? null : null
    );
    const selectedRelation = $derived(selection?.type === "relation" ? model.relations.find((item) => item.id === selection?.id) ?? null : null);
    const selectedNote = $derived(selection?.type === "note" ? (model.notes ?? []).find((item) => item.id === selection?.id) ?? null : null);
    const isEmptyModel = $derived(model.packages.length === 0 && model.classifiers.length === 0);
    // v1.17 §25.2 A7 (0.12.0): 「加载示例」 confirm is skipped when ALL THREE diagrams are empty.
    const classHasManualLayout = $derived(
        Object.keys(model.layout?.packages ?? {}).length > 0 ||
            Object.keys(model.layout?.classifiers ?? {}).length > 0 ||
            Object.keys(model.layout?.notes ?? {}).length > 0 ||
            Object.keys(model.layout?.relations ?? {}).length > 0 ||
            // 0.9.0 §22.2.4 / AC-317: any relation with a line style written (straight / bend, even
            // without bend points) can be reset back to automatic.
            model.relations.some((relation) => relation.lineStyle === "straight" || relation.lineStyle === "bend")
    );
    /** v1.17 §25.2 A1 (0.12.0): sequence helpers — current diagram, existence checks, counts. */
    const seqDiagrams = $derived(model.sequence ?? []);
    const seqHasContent = $derived(hasSequenceContent(model.sequence));
    /** Active sequence diagram: activeSeqId if it still exists, else the first diagram (or null). */
    const activeSeqDiagram = $derived.by<SequenceDiagram | null>(() => {
        if (seqDiagrams.length === 0) {
            return null;
        }
        return (activeSeqId ? seqDiagrams.find((item) => item.id === activeSeqId) : undefined) ?? seqDiagrams[0];
    });
    const seqActiveEmpty = $derived(!activeSeqDiagram || activeSeqDiagram.participants.length === 0);
    const seqAnyEmpty = $derived(!seqHasContent);
    /** v1.17 §25.2 A5: caption size of the sequence canvas — from the same layout source as the export. */
    const seqCanvasSize = $derived.by(() => {
        if (!activeSeqDiagram || seqActiveEmpty) {
            return { w: 0, h: 0 };
        }
        const info = computeSequenceLayout(activeSeqDiagram, model);
        return { w: info.width, h: info.height };
    });
    // ---- v1.10 §20.2–§20.5: use case diagram view state / derived values ----
    const ucEmpty = $derived(!hasUseCaseContent(model.useCase));
    const isEmptyBoth = $derived(isEmptyModel && ucEmpty);
    /** v1.17 §25.2 A7: all three diagrams empty → 加载示例 loads directly (no confirm). */
    const isEmptyAll = $derived(isEmptyBoth && seqAnyEmpty);
    const hasUcManualLayout = $derived(
        Object.keys(model.useCase?.layout?.actors ?? {}).length > 0 ||
            Object.keys(model.useCase?.layout?.useCases ?? {}).length > 0 ||
            Object.keys(model.useCase?.layout?.boundaries ?? {}).length > 0
    );
    /** 「重置布局」: enabled only when the ACTIVE diagram has manual overrides (§20.5.4 / AC-266); disabled in the sequence view (AC-421). */
    const hasManualLayout = $derived(activeDiagram === "sequence" ? false : activeDiagram === "usecase" ? hasUcManualLayout : classHasManualLayout);
    const activeEmpty = $derived(activeDiagram === "sequence" ? seqActiveEmpty : activeDiagram === "usecase" ? ucEmpty : isEmptyModel);
    const ucLayoutInfo = $derived(computeUseCaseLayout(model.useCase));
    const ucLayoutSize = $derived({ w: ucLayoutInfo.width, h: ucLayoutInfo.height });
    const ucCounts = $derived(useCaseCounts(model.useCase ?? { actors: [], boundaries: [], useCases: [], relations: [] }));
    const canvasAriaText = $derived(activeDiagram === "sequence" ? t("seqCanvasAria") : activeDiagram === "usecase" ? t("ucCanvasAria") : t("canvasAria"));
    const canvasHintText = $derived(activeDiagram === "sequence" ? t("seqCanvasHint") : activeDiagram === "usecase" ? t("ucCanvasHint") : t("canvasHint"));
    const canvasHintTitle = $derived(activeDiagram === "sequence" ? t("seqCanvasHintTitle") : activeDiagram === "usecase" ? t("ucCanvasHintTitle") : undefined);
    const selectedUcUseCase = $derived(ucSelection?.type === "usecase" ? findUseCase(model, ucSelection.id) ?? null : null);
    const zoomPct = $derived(zoomPercent(zoom));
    const zoomAtMin = $derived(zoom <= ZOOM_MIN + 1e-6);
    const zoomAtMax = $derived(zoom >= ZOOM_MAX - 1e-6);

    // v0.2.0 §10.11: while adding a member line the preview shows the lines already committed with
    // Enter plus one trailing empty placeholder row (a draft — never written to the store until the
    // editor closes: Esc / empty line / blur). The box and its packages grow live with each row.
    const displayModel = $derived.by<Model>(() => {
        const mu = memberUi;
        if (!mu) {
            return model;
        }
        const classifier = model.classifiers.find((item) => item.id === mu.nodeId);
        if (!classifier) {
            return model;
        }
        const drafts: MemberLine[] = [
            ...mu.committed.map((text, index) => ({ id: `__draft_${index}`, text })),
            { id: "__draft_placeholder", text: "" }
        ];
        const lines: MemberLine[] = [...classifier[mu.list], ...drafts];
        const next: Classifier = mu.list === "attributes" ? { ...classifier, attributes: lines } : { ...classifier, methods: lines };
        return { ...model, classifiers: model.classifiers.map((item) => (item.id === classifier.id ? next : item)) };
    });
    const currentLayout = $derived.by(() => computeClassLayout(displayModel, english ? "en" : "zh"));
    const layoutSize = $derived({ w: currentLayout.width, h: currentLayout.height });
    const canvasCaptionText = $derived(
        activeDiagram === "sequence"
            ? seqActiveEmpty
                ? t("seqCanvasCaptionEmpty")
                : tf("seqCanvasCaption", { w: seqCanvasSize.w, h: seqCanvasSize.h })
            : activeDiagram === "usecase"
              ? ucEmpty
                  ? t("ucCanvasCaptionEmpty")
                  : tf("ucCanvasCaption", { w: ucLayoutSize.w, h: ucLayoutSize.h })
              : isEmptyModel
                ? t("canvasCaptionEmpty")
                : tf("canvasCaption", { w: layoutSize.w, h: layoutSize.h })
    );

    // If the edited element disappears from the model (deleted / model replaced), close its editor
    // so the canvas is never stuck in editing mode.
    $effect(() => {
        const r = renameUi;
        if (r) {
            const exists = r.type === "node" ? model.classifiers.some((item) => item.id === r.id) : model.packages.some((item) => item.id === r.id);
            if (!exists) {
                closeRenameUi();
            }
        }
        const mu = memberUi;
        if (mu && !model.classifiers.some((item) => item.id === mu.nodeId)) {
            memberUi = null;
        }
        const nu = noteUi;
        if (nu && !(model.notes ?? []).some((item) => item.id === nu.id)) {
            closeNoteUi();
        }
        // v1.9 §18 / v1.10 §20.7: a picker whose relation no longer exists closes (deleted / model replaced).
        const km = kindMenu;
        if (km && km.domain === "class" && !model.relations.some((item) => item.id === km.relationId)) {
            closeKindMenu();
        }
        if (km && km.domain === "usecase" && !findUseCaseRelation(model, km.relationId)) {
            closeKindMenu();
        }
        // v1.10 §20.2: a stale use case selection (deleted element / cleared model) is cleared.
        const usel = ucSelection;
        if (usel) {
            const exists =
                usel.type === "actor"
                    ? findActor(model, usel.id) !== undefined
                    : usel.type === "usecase"
                      ? findUseCase(model, usel.id) !== undefined
                      : usel.type === "boundary"
                        ? findBoundary(model, usel.id) !== undefined
                        : findUseCaseRelation(model, usel.id) !== undefined;
            if (!exists) {
                ucSelection = null;
            }
        }
        // v1.17 §25.2 A1 (0.12.0): a stale sequence selection (deleted object / removed diagram) is cleared;
        // activeSeqId pointing at a removed diagram falls back to the first diagram or null.
        if (activeSeqId !== null && !findSeqDiagram(model, activeSeqId)) {
            activeSeqId = fallbackActiveSeqId();
        }
        const ssel = seqSelection;
        if (ssel) {
            const curDiagramId = activeSeqDiagram?.id ?? null;
            if (ssel.type === "seqDiagram") {
                if (!findSeqDiagram(model, ssel.id)) {
                    seqSelection = null;
                }
            } else if (validSeqSelection(ssel, curDiagramId) === null) {
                // The object may have moved to another diagram (undo of a delete focused elsewhere).
                const owner = (model.sequence ?? []).find((diagram) => validSeqSelection(ssel, diagram.id) !== null);
                if (owner) {
                    activeSeqId = owner.id;
                } else {
                    seqSelection = null;
                }
            }
        }
        // v1.5 §11.4: a cascade delete removes notes — clear a stale note selection.
        const sel = selection;
        if (sel?.type === "note" && !(model.notes ?? []).some((item) => item.id === sel.id)) {
            selection = null;
        }
    });

    // ---- v1.9 §19 (0.6.0): model tree collapse / expand — pure view state, never persisted ----
    const UNASSIGNED_TREE_KEY = "group:__unassigned__";
    /** v1.10 §20.3: category rows (类图 / 用例图) toggle keys. */
    const CAT_CLASS_KEY = "cat:class";
    const CAT_USECASE_KEY = "cat:usecase";
    /** Collapsed tree keys: `pkg:<id>` for packages, `group:__unassigned__` for the unassigned group. */
    let collapsedTree = $state<string[]>([]);

    function toggleTreeKey(key: string): void {
        collapsedTree = collapsedTree.includes(key) ? collapsedTree.filter((item) => item !== key) : [...collapsedTree, key];
    }

    /** Removes `keys` from the collapsed set (selection reveal — expands the collapsed ancestors). */
    function revealTreeKeys(keys: string[]): void {
        if (collapsedTree.length === 0) {
            return;
        }
        const keep = collapsedTree.filter((item) => !keys.includes(item));
        if (keep.length !== collapsedTree.length) {
            collapsedTree = keep;
        }
    }

    /**
     * Tree keys of the ancestors that hide the current selection: for a classifier inside a package
     * (or inside a nested package) its package chain; for an unassigned classifier the unassigned
     * group; for a package its parent chain (never the package itself — a selected collapsed package
     * stays collapsed). Relations / notes / no selection → [].
     */
    function ancestorTreeKeysForSelection(sel: Selection | null): string[] {
        const chain: string[] = [];
        const pushAncestors = (startParentId: string | null): string[] => {
            const out: string[] = [];
            const guard = new Set<string>();
            let cur = startParentId;
            while (cur !== null && !guard.has(cur)) {
                guard.add(cur);
                out.push(`pkg:${cur}`);
                cur = model.packages.find((item) => item.id === cur)?.parentId ?? null;
            }
            return out;
        };
        if (!sel) {
            return chain;
        }
        if (sel.type === "classifier") {
            const node = model.classifiers.find((item) => item.id === sel.id);
            if (!node) {
                return chain;
            }
            if (node.packageId === null) {
                // v1.10 §20.3.2: any class selection also treats the 类图 category as an ancestor key.
                return [CAT_CLASS_KEY, UNASSIGNED_TREE_KEY];
            }
            return [CAT_CLASS_KEY, ...pushAncestors(node.packageId)];
        }
        if (sel.type === "package") {
            const pkg = model.packages.find((item) => item.id === sel.id);
            if (!pkg || pkg.parentId === null) {
                return [CAT_CLASS_KEY];
            }
            return [CAT_CLASS_KEY, ...pushAncestors(pkg.parentId)];
        }
        // relation / note: the 类图 category itself is the only ancestor.
        return [CAT_CLASS_KEY];
    }

    /** v1.10 §20.3.5: ancestors hiding a use case selection — the 用例图 category + its boundary / group. */
    function ucAncestorTreeKeysForSelection(sel: UcSelection | null): string[] {
        if (!sel) {
            return [];
        }
        const keys = [CAT_USECASE_KEY];
        if (sel.type === "usecase") {
            const node = model.useCase?.useCases.find((item) => item.id === sel.id);
            if (node) {
                keys.push(node.boundaryId ? `sb:${node.boundaryId}` : "ucgroup:unassigned");
            }
        } else if (sel.type === "actor") {
            keys.push("ucgroup:actors");
        }
        return keys;
    }

    const selectedAncestorKeys = $derived.by(() => ancestorTreeKeysForSelection(selection));
    const ucSelectedAncestorKeys = $derived.by(() => ucAncestorTreeKeysForSelection(ucSelection));
    let lastRevealedSelection: Selection | null | undefined = undefined;
    let lastRevealedKeySig = "";
    let lastRevealedUcSelection: UcSelection | null | undefined = undefined;
    let lastRevealedUcKeySig = "";
    /**
     * v1.9 §19.5 + v1.10 §20.3.5 selection reveal: runs when the selection changes (every select sets
     * a fresh Selection object — re-clicking the same object reveals again) or when the model changes
     * the selected object's ancestor chain (e.g. moving it into another package / boundary). Collapsing
     * an ancestor manually (toggleTreeKey) never touches selection / the chain, so a manual collapse of
     * the selected object's package is kept; unrelated edits leave the chain signature unchanged.
     * collapsedTree is only read inside untrack so toggling never re-triggers this effect.
     */
    $effect(() => {
        const sel = selection;
        const keys = selectedAncestorKeys;
        const sig = keys.join("|");
        const forced = sel !== lastRevealedSelection;
        lastRevealedSelection = sel;
        if (forced || sig !== lastRevealedKeySig) {
            lastRevealedKeySig = sig;
            if (keys.length > 0) {
                untrack(() => revealTreeKeys(keys));
            }
        }
    });
    $effect(() => {
        const sel = ucSelection;
        const keys = ucSelectedAncestorKeys;
        const sig = keys.join("|");
        const forced = sel !== lastRevealedUcSelection;
        lastRevealedUcSelection = sel;
        if (forced || sig !== lastRevealedUcKeySig) {
            lastRevealedUcKeySig = sig;
            if (keys.length > 0) {
                untrack(() => revealTreeKeys(keys));
            }
        }
    });

    // ---- v1.10 §20.2: view switching (pure view state) ----

    /**
     * Switches the active diagram. Pure view state: zoom resets to 100%, scroll returns to the
     * top-left, floating menus / inline editors close and in-flight drags cancel (the inactive canvas
     * unmounts); both selections (class / use case) and the tree collapse state are kept.
     */
    function setActiveDiagram(view: "class" | "usecase" | "sequence"): void {
        if (view === activeDiagram) {
            return;
        }
        closeCreateMenu();
        closeKindMenu();
        exitNotePick();
        resetAllPointerTimers();
        if (renameUi) {
            closeRenameUi();
        }
        if (noteUi) {
            closeNoteUi();
        }
        if (memberUi) {
            memberUi = null;
        }
        ucCanvasRef?.cancelDrag?.();
        seqCanvasRef?.cancelDrag?.();
        canvasDragging = false;
        ucDragging = false;
        seqDragging = false;
        // 0.15.0 §28.6 (AC-545): switching the view clears every multi-selection set (and its marquee).
        multiSelection = null;
        ucMultiSelection = null;
        seqMultiSelection = null;
        activeDiagram = view;
        zoom = 1;
        if (scrollEl) {
            scrollEl.scrollLeft = 0;
            scrollEl.scrollTop = 0;
        }
    }

    function setUcSelection(next: UcSelection | null): void {
        ucSelection = next;
        ucMultiSelection = null;
    }

    /** Tree use case row click / Enter: select (and switch to the use case view when needed). */
    function onTreeSelectUc(next: { type: "actor" | "usecase" | "boundary"; id: string }): void {
        if (activeDiagram !== "usecase") {
            setActiveDiagram("usecase");
        }
        ucSelection = { type: next.type, id: next.id };
        ucMultiSelection = null;
    }

    /** v1.17 §25.2 A1 (0.12.0): sequence selection (canvas / list / tree) — clears class / use case multi sets.
     *  0.13.0 §26.3 (AC-489): selecting another object ends chained linking / closes an open draft. */
    function setSeqSelection(next: SeqSelection | null): void {
        if (seqCanvasRef && (seqDragging || next !== null)) {
            const kind = seqCanvasRef.transientKind?.();
            if (kind === "draft" || kind === "chain") {
                seqCanvasRef.cancelForSelection?.();
            }
        }
        seqSelection = next;
        seqMultiSelection = null;
        seqFocusTarget = null;
    }

    /** v1.17 §25.2 A2 (0.12.0): tree sequence row click — select, switch to the sequence view and
     *  activate the owning diagram when the object does not live in the current one (AC-419 / AC-457). */
    function onTreeSelectSeq(next: { type: SeqSelection["type"]; id: string; diagramId: string }): void {
        const owner = findSeqDiagram(model, next.type === "seqDiagram" ? next.id : next.diagramId);
        const current = activeSeqDiagram;
        let diagramId = owner?.id ?? null;
        if (next.type !== "seqDiagram" && owner && current && current.id !== owner.id) {
            // Only switch the active diagram when the object is not in the current one.
            const existsInCurrent = validSeqSelection({ type: next.type, id: next.id }, current.id) !== null;
            diagramId = existsInCurrent ? current.id : owner.id;
        }
        if (diagramId !== null) {
            activeSeqId = diagramId;
        }
        if (activeDiagram !== "sequence") {
            setActiveDiagram("sequence");
        }
        seqCanvasRef?.cancelForSelection?.();
        seqSelection = { type: next.type, id: next.id };
        seqMultiSelection = null;
        seqFocusTarget = null;
    }

    /** v1.10 §20.2: top-bar view tabs — ← / → (and Home / End) switch diagrams and move focus. */
    const VIEW_TAB_ORDER: Array<"class" | "usecase" | "sequence"> = ["class", "usecase", "sequence"];
    const VIEW_TAB_IDS: Record<"class" | "usecase" | "sequence", string> = {
        class: "uml-tab-class",
        usecase: "uml-tab-usecase",
        sequence: "uml-tab-sequence"
    };

    function onViewTabKeyDown(event: KeyboardEvent, current: "class" | "usecase" | "sequence"): void {
        const index = VIEW_TAB_ORDER.indexOf(current);
        let next: "class" | "usecase" | "sequence" | null = null;
        if (event.key === "ArrowLeft") {
            next = VIEW_TAB_ORDER[(index + VIEW_TAB_ORDER.length - 1) % VIEW_TAB_ORDER.length];
        } else if (event.key === "ArrowRight") {
            next = VIEW_TAB_ORDER[(index + 1) % VIEW_TAB_ORDER.length];
        } else if (event.key === "Home") {
            next = "class";
        } else if (event.key === "End") {
            next = "sequence";
        }
        if (next === null) {
            return;
        }
        event.preventDefault();
        setActiveDiagram(next);
        const id = VIEW_TAB_IDS[next];
        void tick().then(() => {
            document.getElementById(id)?.focus();
        });
    }

    function round1(value: number): number {
        return Math.round(value * 10) / 10;
    }

    const renameAriaText = $derived.by(() => {
        const r = renameUi;
        if (!r) {
            return "";
        }
        if (r.type === "pkg") {
            return t("renamePkgAria");
        }
        const classifier = model.classifiers.find((item) => item.id === r.id);
        return classifier?.kind === "interface" ? t("renameInterfaceAria") : t("renameClassAria");
    });

    /** Overlay geometry relative to the SVG's top-left (stage wrapper), already × zoom. */
    const renameGeometry = $derived.by(() => {
        const r = renameUi;
        if (!r) {
            return null;
        }
        const z = zoom > 0 ? zoom : 1;
        if (r.type === "node") {
            const box = currentLayout.boxes[r.id];
            const metrics = currentLayout.metrics[r.id];
            const classifier = model.classifiers.find((item) => item.id === r.id);
            if (!box || !metrics || !classifier) {
                return null;
            }
            const isIface = classifier.kind === "interface";
            const width = Math.max(box.w - 8, 150);
            const height = 20;
            const wx = box.x + box.w / 2 - width / 2;
            const wy = isIface ? box.y + 22.5 : box.y + (metrics.headerH - height) / 2;
            return {
                kind: isIface ? "interface" : "class",
                left: round1(wx * z),
                top: round1(wy * z),
                width: round1(width * z),
                height: round1(height * z),
                fontSize: round1(CLASS_GEOM.NAME_FS * z)
            };
        }
        const box = currentLayout.pkgBoxes[r.id];
        if (!box) {
            return null;
        }
        const tabW = box.tabW || 120;
        const width = Math.max(tabW - 6, 124);
        const height = 20;
        const wx = box.x + tabW / 2 - width / 2;
        const wy = box.y + 2;
        return {
            kind: "pkg",
            left: round1(wx * z),
            top: round1(wy * z),
            width: round1(width * z),
            height: round1(height * z),
            fontSize: round1(11.5 * z)
        };
    });

    const memberAriaText = $derived.by(() => {
        const mu = memberUi;
        if (!mu) {
            return "";
        }
        return mu.list === "attributes" ? t("inlineAddAttrAria") : t("inlineAddMethodAria");
    });

    const memberPlaceholderText = $derived.by(() => {
        const mu = memberUi;
        if (!mu) {
            return "";
        }
        const classifier = model.classifiers.find((item) => item.id === mu.nodeId);
        const isIface = classifier?.kind === "interface";
        if (mu.list === "attributes") {
            return isIface ? t("quickAttrPlaceholderInterface") : t("quickAttrPlaceholderClass");
        }
        return isIface ? t("quickMethodPlaceholderInterface") : t("quickMethodPlaceholderClass");
    });

    /** Overlay geometry of the trailing placeholder row (world coordinates × zoom, relative to the SVG). */
    const memberGeometry = $derived.by(() => {
        const mu = memberUi;
        if (!mu) {
            return null;
        }
        const z = zoom > 0 ? zoom : 1;
        const box = currentLayout.boxes[mu.nodeId];
        const metrics = currentLayout.metrics[mu.nodeId];
        const classifier = displayModel.classifiers.find((item) => item.id === mu.nodeId);
        if (!box || !metrics || !classifier) {
            return null;
        }
        const rowH = CLASS_GEOM.ROW_H;
        const lines = classifier[mu.list];
        const rowIdx = Math.max(0, lines.length - 1);
        const rowY = mu.list === "attributes" ? metrics.headerH + rowIdx * rowH : metrics.headerH + metrics.attrH + rowIdx * rowH;
        const width = Math.max(80, box.w - 8);
        return {
            left: round1((box.x + 4) * z),
            top: round1((box.y + rowY + 0.5) * z),
            width: round1(width * z),
            height: round1((rowH + 1) * z),
            fontSize: round1(CLASS_GEOM.MEM_FS * z)
        };
    });

    /** v1.5 §11.4: inline note editor overlay geometry — covers the note label box × zoom, font 11.5 × zoom. */
    const noteGeometry = $derived.by(() => {
        const nu = noteUi;
        if (!nu) {
            return null;
        }
        const z = zoom > 0 ? zoom : 1;
        const box = currentLayout.noteBoxes[nu.id];
        if (!box) {
            return null;
        }
        return {
            left: round1(box.x * z),
            top: round1(box.y * z),
            width: round1(box.w * z),
            height: round1(box.h * z),
            fontSize: round1(11.5 * z)
        };
    });

    const noticeText = $derived(
        localizeNotice(storeState.loadWarning || storeState.notice, english) || (storeState.conflict ? t("conflictNotice") : "")
    );
    let lastNoticeText = "";
    $effect(() => {
        if (noticeText !== lastNoticeText) {
            lastNoticeText = noticeText;
            noticeDismissed = false;
        }
    });

    // v1.8 §17.9 (0.5.0 F7): the load-avoidance toast is scheduled whenever the workspace is loaded and
    // moves are still pending. Reading `storeState.loaded` / `storeState.file` makes this re-run on
    // mount (the panel usually mounts after `store.load()` — including SiYuan auto-restoring the tab at
    // boot) and after later store publishes (a cold boot where the restored panel mounts before the
    // plugin's initial load finishes). The moves are consumed inside the timer, not here.
    $effect(() => {
        if (!storeState.loaded || !storeState.file) {
            return;
        }
        scheduleLoadAvoidToast();
    });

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

    // ---- v1.13 §22.4 C 更新检测与提醒 (AC-331–AC-336) ----

    $effect(() => {
        if (!update) {
            return;
        }
        return update.subscribe((value) => {
            updateState = value;
        });
    });

    /**
     * Shows the success toast once for the marker a successful update leaves
     * for the instance the kernel reloads. Returns true when a marker was
     * consumed (the marker is cleared, so it shows exactly once).
     */
    function announceUpdateSuccess(): boolean {
        const version = update?.consumeSuccessNotice() ?? null;
        if (version === null) {
            return false;
        }
        showToast(tf("updateSuccess", { version }), 5000);
        return true;
    }

    /**
     * Update pill click: first flush pending project edits (the 600ms save
     * debounce may still be holding the latest change), then ask the kernel to
     * update. On success the kernel reloads the plugin and the reloaded
     * instance consumes the success marker; if this old instance is still
     * alive after 1.5s it shows the toast here once instead. On failure the
     * pill turns into 「重试更新」 and the truncated reason is toasted (~5s).
     */
    async function handlePluginUpdate(): Promise<void> {
        if (!update) {
            return;
        }
        const version = update.getState().latestVersion;
        await store.flush();
        const ok = await update.update();
        if (ok) {
            if (updateSuccessTimer !== null) {
                clearTimeout(updateSuccessTimer);
            }
            updateSuccessTimer = setTimeout(() => {
                updateSuccessTimer = null;
                announceUpdateSuccess();
            }, 1500);
            return;
        }
        const state = update.getState();
        if (state.phase !== "failed") {
            return;
        }
        const reason = truncateUpdateReason(state.error);
        showToast(
            reason === ""
                ? tf("updateFailedNoReason", { version })
                : tf("updateFailed", { version, reason }),
            5000
        );
    }

    /**
     * v1.8 §17.9 (0.5.0 F7): a project was legalised while the workspace loaded → show the deferred
     * load-avoidance toast. The pending moves are only *peeked* when scheduling and *consumed* when the
     * toast is really shown: an instance torn down before the timer fires (SiYuan restoring the custom
     * tab at boot) neither swallows the notice nor consumes it, so the next mount schedules it again
     * and the toast appears exactly once on whichever instance survives.
     */
    function scheduleLoadAvoidToast(): void {
        if (loadAvoidTimer !== null || store.peekAvoidMoved().length === 0) {
            return;
        }
        loadAvoidTimer = setTimeout(() => {
            loadAvoidTimer = null;
            if (!panelEl || !panelEl.isConnected) {
                return;
            }
            const moved = store.consumeAvoidMoved();
            if (moved.length === 0) {
                return;
            }
            const text = avoidToastText(store.getState().file.model, moved);
            if (text !== "") {
                showToast(text, AVOID_LOAD_TOAST_MS);
            }
        }, AVOID_LOAD_TOAST_DELAY_MS);
    }

    function askConfirm(title: string, lines: string[], onConfirm: () => void, confirmLabel?: string): void {
        closeKindMenu();
        exitNotePick();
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

    function openHelp(): void {
        closeKindMenu();
        exitNotePick();
        helpOpen = true;
    }

    // ---- v0.9.0 §22.3.4 (B3): transient click-to-attach note pick state ----

    /** Enters the pick state: the canvas cursor turns crosshair and the hint bar appears; nothing is written. */
    function enterNotePick(): void {
        closeCreateMenu();
        closeKindMenu();
        notePick = true;
    }

    /** Leaves the pick state (target attached, cancelled, view / project change, dialog or inline editor opened). */
    function exitNotePick(): void {
        notePick = false;
    }

    // ---- Double-click on blank canvas → create menu (v0.2.0 §10.1 / §10.2, AC-57–60) ----

    function pkgDisplayName(pid: string): string {
        const pkg = model.packages.find((item) => item.id === pid);
        return pkg ? packageTreeName(pkg) : t("unnamedPackage");
    }

    async function openCreateMenu(
        clientX: number,
        clientY: number,
        vx: number,
        vy: number,
        pkgId: string | null,
        view: "class" | "usecase" = "class",
        boundaryId: string | null = null
    ): Promise<void> {
        closeQuickMenu();
        createMenu = { clientX, clientY, vx, vy, pkgId, view, boundaryId };
        await tick();
        if (!createMenu) {
            return;
        }
        if (createMenuEl) {
            const w = createMenuEl.offsetWidth;
            const h = createMenuEl.offsetHeight;
            if (w > 0 || h > 0) {
                createMenuSize = { w, h };
            }
            createMenuEl.querySelector<HTMLButtonElement>(".uml-create-item")?.focus();
        }
    }

    /** v1.10 §20.5.4: double-click on blank use case canvas (inside a boundary or outside) → 3-item create menu. */
    function onUcOpenCreateMenu(menu: { clientX: number; clientY: number; vx: number; vy: number; boundaryId: string | null }): void {
        if (confirmState || exportState || helpOpen) {
            return;
        }
        closeKindMenu();
        switcher?.closeMenu?.();
        void openCreateMenu(menu.clientX, menu.clientY, menu.vx, menu.vy, null, "usecase", menu.boundaryId);
    }

    function closeCreateMenu(): void {
        createMenu = null;
        createMenuSize = { w: 0, h: 0 };
    }

    /**
     * v0.9.0 §22.3.3 / §22.3.4 (B2 / B3): create-menu「＋ 添加备注」— inside a package it attaches a
     * new note to that package through the same addNoteToTarget path as the right-panel entry; at
     * the top level (pkgId null) it enters the transient click-to-attach pick state instead.
     */
    function chooseNoteFromCreateMenu(): void {
        const cm = createMenu;
        if (!cm || cm.view !== "class" || notesFull) {
            return;
        }
        const pkgId = cm.pkgId;
        closeCreateMenu();
        if (pkgId !== null) {
            addNoteToTarget("package", pkgId);
            return;
        }
        enterNotePick();
    }

    /** Maps the double-click point to view / page coordinates and opens the menu for the innermost package under it. */
    function openCreateMenuAt(clientX: number, clientY: number): void {
        closeKindMenu();
        const lang = english ? "en" : "zh";
        const empty = isEmptyModel;
        let vx: number;
        let vy: number;
        let pkgId: string | null = null;
        if (empty) {
            const rect = scrollEl?.getBoundingClientRect();
            vx = Math.max(CLASS_GEOM.MARGIN, clientX - (rect?.left ?? 0) + (scrollEl?.scrollLeft ?? 0) - 14);
            vy = Math.max(CLASS_GEOM.MARGIN, clientY - (rect?.top ?? 0) + (scrollEl?.scrollTop ?? 0) - 14);
        } else {
            const layout = computeClassLayout(model, lang);
            const svg = svgInScroller();
            const rect = svg?.getBoundingClientRect();
            if (rect && rect.width > 0) {
                const pt = clientToViewPoint(rect, zoom, layout.width, clientX, clientY);
                vx = pt.x;
                vy = pt.y;
            } else {
                const srect = scrollEl?.getBoundingClientRect();
                vx = Math.max(CLASS_GEOM.MARGIN, clientX - (srect?.left ?? 0) + (scrollEl?.scrollLeft ?? 0));
                vy = Math.max(CLASS_GEOM.MARGIN, clientY - (srect?.top ?? 0) + (scrollEl?.scrollTop ?? 0));
            }
            pkgId = innermostPackageAt(model, layout.pkgBoxes, { x: vx, y: vy });
        }
        void openCreateMenu(clientX, clientY, vx, vy, pkgId);
    }

    // ---- v1.9 §18 (0.6.0): relation-kind picker (double-click a relation line) ----

    /** Small line-type glyph for a relation kind (48×16 SVG; hollow markers stay hollow, all strokes currentColor). */
    function kindGlyphSvg(kind: RelationKind | UseCaseRelationKind): string {
        const ln = (x1: number, x2: number, dashed: boolean): string =>
            `<line x1="${x1}" y1="8" x2="${x2}" y2="8" stroke="currentColor" stroke-width="1.4"${
                dashed ? ' stroke-dasharray="4 3"' : ""
            } stroke-linecap="round"/>`;
        let el = "";
        if (kind === "INHERITANCE") {
            el = ln(1, 33, false) + '<polygon points="47,8 33,2.5 33,13.5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>';
        } else if (kind === "REALIZATION") {
            el = ln(1, 33, true) + '<polygon points="47,8 33,2.5 33,13.5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>';
        } else if (kind === "ASSOCIATION") {
            el = ln(1, 47, false);
        } else if (kind === "DIRECTED_ASSOCIATION") {
            el = ln(1, 38, false) + '<path d="M38 3 L47 8 L38 13" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>';
        } else if (kind === "AGGREGATION") {
            el =
                '<polygon points="1,8 7.5,4 14,8 7.5,12" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>' +
                ln(14, 47, false);
        } else if (kind === "COMPOSITION") {
            el =
                '<polygon points="1,8 7.5,4 14,8 7.5,12" fill="currentColor" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>' +
                ln(14, 47, false);
        } else if (kind === "DEPENDENCY" || kind === "INCLUDE" || kind === "EXTEND") {
            el = ln(1, 38, true) + '<path d="M38 3 L47 8 L38 13" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>';
        } else if (kind === "GENERALIZATION") {
            el = ln(1, 33, false) + '<polygon points="47,8 33,2.5 33,13.5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>';
        }
        return `<svg viewBox="0 0 48 16" width="48" height="16" aria-hidden="true" focusable="false">${el}</svg>`;
    }

    function closeKindMenu(): void {
        kindMenu = null;
        kindMenuSize = { w: 0, h: 0 };
    }

    /**
     * Opens the relation-kind picker for `relationId` at the double-click point. Only the kinds the
     * current endpoint kinds allow are listed (same source as the right-panel kind select); a kind that
     * already exists with the same direction is greyed out. The option list is snapshotted on open; the
     * pick handler re-validates against the live model (defensive path).
     */
    async function openKindMenu(relationId: string, clientX: number, clientY: number): Promise<void> {
        if (confirmState || exportState || helpOpen) {
            return;
        }
        const relation = model.relations.find((item) => item.id === relationId);
        const from = relation ? model.classifiers.find((item) => item.id === relation.fromId) ?? null : null;
        const to = relation ? model.classifiers.find((item) => item.id === relation.toId) ?? null : null;
        if (!relation || !from || !to) {
            return;
        }
        closeCreateMenu();
        switcher?.closeMenu?.();
        const options: KindMenuOption[] = allowedRelationKinds(from.kind, to.kind).map((kind) => {
            const current = kind === relation.kind;
            return {
                kind,
                current,
                duplicate: !current && findDuplicateRelation(model, kind, relation.fromId, relation.toId, relation.id) !== undefined
            };
        });
        kindMenu = {
            domain: "class",
            relationId,
            fromName: classifierTreeName(from),
            toName: classifierTreeName(to),
            clientX,
            clientY,
            options
        };
        kindMenuSize = { w: 0, h: 0 };
        await tick();
        if (!kindMenu || !kindMenuEl) {
            return;
        }
        const w = kindMenuEl.offsetWidth;
        const h = kindMenuEl.offsetHeight;
        if (w > 0 || h > 0) {
            kindMenuSize = { w, h };
        }
        const target =
            kindMenuEl.querySelector<HTMLButtonElement>('.uml-kind-item[aria-checked="true"]') ??
            kindMenuEl.querySelector<HTMLButtonElement>('.uml-kind-item:not([aria-disabled="true"])');
        target?.focus();
    }

    function enabledKindItems(): HTMLButtonElement[] {
        return Array.from(kindMenuEl?.querySelectorAll<HTMLButtonElement>('.uml-kind-item:not([aria-disabled="true"])') ?? []);
    }

    /** Greyed-out duplicate item: keep the picker open, leave focus on the current item, no toast, no write. */
    function onKindItemClick(option: KindMenuOption): void {
        if (option.duplicate) {
            return;
        }
        if (kindMenu?.domain === "usecase") {
            chooseUcKind(option.kind as UseCaseRelationKind);
            return;
        }
        chooseKind(option.kind as RelationKind);
    }

    /** v0.9.0 §22.3.2 (B1): class relation picker「＋ 添加备注」— closes the picker, same path as the right panel. */
    function onKindNoteClick(): void {
        const menu = kindMenu;
        if (!menu || menu.domain !== "class" || notesFull) {
            return;
        }
        const relationId = menu.relationId;
        closeKindMenu();
        addNoteToTarget("relation", relationId);
    }

    /**
     * Switches the relation kind through the same data path as the right-panel select
     * (`updateRelation(m, id, { kind })`): only `kind` changes; id / endpoints / label / multiplicities /
     * manual route / notes / association class are kept. Current kind → close only. Rejected (duplicate /
     * illegal endpoint) → toast + keep the picker open. Success → close + toast.
     */
    function chooseKind(kind: RelationKind): void {
        const menu = kindMenu;
        if (!menu) {
            return;
        }
        const relation = model.relations.find((item) => item.id === menu.relationId);
        if (!relation) {
            closeKindMenu();
            return;
        }
        if (kind === relation.kind) {
            closeKindMenu();
            return;
        }
        const from = model.classifiers.find((item) => item.id === relation.fromId) ?? null;
        const to = model.classifiers.find((item) => item.id === relation.toId) ?? null;
        let reason: string | null = null;
        if (!from || !to) {
            reason = "起点或终点不存在";
        } else {
            reason = relationEndpointError(kind, from.kind, to.kind);
            if (reason === null && findDuplicateRelation(model, kind, relation.fromId, relation.toId, relation.id)) {
                reason = duplicateRelationMessage(model, kind, relation.fromId, relation.toId);
            }
        }
        if (reason !== null) {
            showToast(tf("toastEdgeKindFailed", { reason: localizeReason(reason, english) }));
            return;
        }
        const relationId = relation.id;
        store.update((m) => {
            updateRelation(m, relationId, { kind });
        });
        closeKindMenu();
        showToast(tf("toastEdgeKindSwitched", { kind: relShort(kind) }), 2600);
    }

    function onKindMenuKeyDown(event: KeyboardEvent): void {
        if (!kindMenu) {
            return;
        }
        // Only the keys the picker handles are swallowed; other shortcuts (Delete / F2 / Ctrl+zoom) still
        // reach the window handler while the picker is open (spec §18.3 implementation note).
        const handledKeys = ["Escape", "Tab", "ArrowDown", "ArrowUp", "Home", "End", "Enter", " "];
        if (!handledKeys.includes(event.key)) {
            return;
        }
        event.stopPropagation();
        if (event.key === "Escape") {
            event.preventDefault();
            closeKindMenu();
            return;
        }
        if (event.key === "Tab") {
            // Items are tabindex="-1" (focus is script-managed), so Tab always moves out of the picker.
            event.preventDefault();
            closeKindMenu();
            return;
        }
        const items = enabledKindItems();
        if (items.length === 0) {
            return;
        }
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            const step = event.key === "ArrowDown" ? 1 : -1;
            const next = index < 0 ? (step > 0 ? 0 : items.length - 1) : (index + step + items.length) % items.length;
            items[next].focus();
            return;
        }
        if (event.key === "Home" || event.key === "End") {
            event.preventDefault();
            items[event.key === "Home" ? 0 : items.length - 1].focus();
            return;
        }
        if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            const item = index >= 0 ? items[index] : items[0];
            const kind = item.getAttribute("data-kind");
            // v0.9.0 §22.3.2 (B1): the trailing「＋ 添加备注」item is not a relation kind — attach a note.
            if (kind === "__note") {
                onKindNoteClick();
                return;
            }
            const option = kind ? kindMenu.options.find((entry) => entry.kind === kind) : undefined;
            if (option) {
                onKindItemClick(option);
            }
        }
    }

    function onKindMenuFocusOut(event: FocusEvent): void {
        if (!kindMenu) {
            return;
        }
        const next = event.relatedTarget as Node | null;
        if (!next || !kindMenuEl || !kindMenuEl.contains(next)) {
            closeKindMenu();
        }
    }

    function resetBlankDown(): void {
        lastBlankDown = { t: 0, x: 0, y: 0 };
    }

    function resetAllPointerTimers(): void {
        lastBlankDown = { t: 0, x: 0, y: 0 };
        lastNameDown = { t: 0, x: 0, y: 0, key: "" };
        lastMemberDown = { t: 0, x: 0, y: 0, key: "" };
        lastNoteDown = { t: 0, x: 0, y: 0, id: "" };
        lastRoutePointDown = { t: 0, x: 0, y: 0, key: "" };
        lastEdgeDown = { t: 0, x: 0, y: 0, id: "" };
    }

    type CanvasHit =
        | { kind: "name"; key: string }
        | { kind: "member"; key: string }
        | { kind: "note"; id: string }
        | { kind: "route-point"; key: string; relationId: string; index: number }
        | { kind: "edge"; id: string }
        | { kind: "blank" }
        | { kind: "excluded" };

    /**
     * Classifies a canvas pointerdown target for the four mutually exclusive double-click
     * actions (v16 + v1.5): name zone / package tab → inline rename, attribute / method section →
     * inline member row, note label ([data-note]) → inline note edit, anything else blank → create
     * menu. Everything else (frames, edges, note link hit areas, handles, card) is excluded. The
     * ＋ link handle always wins over the name zone.
     */
    function classifyCanvasTarget(target: Element | null, closest: (selector: string) => Element | null): CanvasHit {
        if (closest(".uml-lnk-dot") !== null || closest("[data-lnk-hit]") !== null) {
            // The ＋ handle (visible dot or its transparent hit circle) always wins over the name zone / blank.
            return { kind: "excluded" };
        }
        const noteHit = closest("[data-note]");
        if (noteHit) {
            return { kind: "note", id: noteHit.getAttribute("data-note") ?? "" };
        }
        if (closest("[data-note-link]") !== null) {
            // The dashed-line hit area only selects the note; it never opens a menu or editor.
            return { kind: "excluded" };
        }
        // v1.7 §14.3: route point handle — double-click deletes that waypoint (never the create menu).
        const routePointHit = closest("[data-route-point]");
        if (routePointHit) {
            const key = routePointHit.getAttribute("data-route-point") ?? "";
            const sep = key.lastIndexOf(":");
            const relationId = sep >= 0 ? key.slice(0, sep) : "";
            const index = sep >= 0 ? Number(key.slice(sep + 1)) : -1;
            return { kind: "route-point", key, relationId, index };
        }
        const nameHit = closest("[data-name-hit]");
        if (nameHit) {
            return { kind: "name", key: nameHit.getAttribute("data-name-hit") ?? "" };
        }
        const memberHit = closest("[data-member-hit]");
        if (memberHit) {
            return { kind: "member", key: memberHit.getAttribute("data-member-hit") ?? "" };
        }
        // v1.9 §18: the whole relation group ([data-edge]: halo / line / markers / label / multiplicities /
        // association-class dash) → double-click opens the relation-kind picker. Route point handles were
        // already matched above, so double-clicking a handle still only deletes that waypoint.
        const edgeHit = closest("[data-edge]");
        if (edgeHit) {
            return { kind: "edge", id: edgeHit.getAttribute("data-edge") ?? "" };
        }
        const excluded =
            closest("[data-node]") !== null ||
            closest("[data-route-point]") !== null ||
            closest("[data-pkg-handle]") !== null ||
            closest("[data-node-handle]") !== null ||
            closest(".uml-pkg-tab") !== null ||
            closest(".uml-pkg-tab-text") !== null ||
            closest(".uml-empty-state") !== null ||
            closest(".uml-create-menu") !== null ||
            // The frame <g> itself is not painted (only its box / tab children are hit targets); a
            // pointerdown landing on the group is a synthetic / non-visual target, not blank canvas.
            (target !== null && typeof target.matches === "function" && target.matches(".uml-pkg-frame"));
        return excluded ? { kind: "excluded" } : { kind: "blank" };
    }

    function sameSpot(prev: { t: number; x: number; y: number }, now: number, clientX: number, clientY: number): boolean {
        return prev.t !== 0 && now - prev.t < 450 && Math.hypot(clientX - prev.x, clientY - prev.y) < 6;
    }

    /**
     * Capture-phase double-click detection on the canvas container (v0.2.0 §10.1 implementation note):
     * package / node pointerdown calls preventDefault (for dragging), so browsers never synthesize
     * dblclick. Two pointerdowns (primary button) on the same target within 450ms and 6px trigger the
     * action; the second one is preventDefault + stopPropagation so it never reaches the canvas drag
     * handlers:
     *   - name zone / package tab → inline rename (§10.9)
     *   - attribute / method section → inline member row (§10.11)
     *   - relation line ([data-edge]) → relation-kind picker (§18, v1.9)
     *   - blank canvas → create menu (§10.1)
     * While an inline editor is open, a canvas pointerdown outside the editor only commits / closes
     * it (no select / drag / link) and still counts as the first click of its double-click action.
     */
    function onCanvasPointerDownCapture(event: PointerEvent): void {
        // v1.10 §20.2: the class canvas capture handler is inactive while the use case view is shown
        // (UseCaseCanvas has its own capture handler on its SVG).
        if (activeDiagram !== "class") {
            return;
        }
        // 0.10.0 §23.2.2 (AC-340): Shift presses never count as (or complete) a double-click.
        if (event.shiftKey) {
            resetAllPointerTimers();
            return;
        }
        if (notePick) {
            // v0.9.0 §22.3.4 (B3): click-to-attach — this press is handled before any select / drag /
            // double-click logic. A hit on [data-node] / [data-edge] / [data-pkg] attaches a new note
            // to that target (innermost group; the press is swallowed: no selection change, no drag,
            // no menu, no toast); a note label / dashed link cancels the pick state and lets the
            // press select the note normally; blank canvas, resize handles, the ＋ layer and any
            // other non-target cancel silently and fall through as an ordinary press.
            resetAllPointerTimers();
            if (event.button !== 0) {
                exitNotePick();
                return;
            }
            const pickTarget = event.target as Element | null;
            const pickClosest = (selector: string): Element | null =>
                pickTarget && typeof pickTarget.closest === "function" ? pickTarget.closest(selector) : null;
            if (pickClosest("[data-note]") !== null || pickClosest("[data-note-link]") !== null) {
                exitNotePick();
                return;
            }
            const nodeHit = pickClosest("[data-node]");
            const edgeHit = nodeHit ? null : pickClosest("[data-edge]");
            const pkgHit = nodeHit || edgeHit ? null : pickClosest("[data-pkg]");
            exitNotePick();
            if (nodeHit) {
                event.preventDefault();
                event.stopPropagation();
                addNoteToTarget("classifier", nodeHit.getAttribute("data-node") ?? "");
                return;
            }
            if (edgeHit) {
                event.preventDefault();
                event.stopPropagation();
                addNoteToTarget("relation", edgeHit.getAttribute("data-edge") ?? "");
                return;
            }
            if (pkgHit) {
                event.preventDefault();
                event.stopPropagation();
                addNoteToTarget("package", pkgHit.getAttribute("data-pkg") ?? "");
                return;
            }
            return;
        }
        if (event.button !== 0 || confirmState || exportState || helpOpen) {
            resetAllPointerTimers();
            return;
        }
        const target = event.target as Element | null;
        const closest = (selector: string): Element | null =>
            target && typeof target.closest === "function" ? target.closest(selector) : null;
        // Clicks / double-clicks inside an inline editor input never count as canvas double-clicks.
        if (closest(".inline-rename-wrap") !== null || closest(".inline-member-wrap") !== null || closest(".inline-note-wrap") !== null) {
            resetAllPointerTimers();
            return;
        }
        const now = performance.now();
        const editing = renameUi !== null || memberUi !== null || noteUi !== null;
        if (editing) {
            // First click outside the editor: commit (blur rules) / close, block canvas select / drag / link.
            finishActiveInlineEditorFromCanvas();
            event.preventDefault();
            event.stopPropagation();
            // Still counts as the first click of the matching double-click action (v16).
            const hit = classifyCanvasTarget(target, closest);
            if (hit.kind === "name") {
                lastBlankDown = { t: 0, x: 0, y: 0 };
                lastMemberDown = { t: 0, x: 0, y: 0, key: "" };
                lastNoteDown = { t: 0, x: 0, y: 0, id: "" };
                lastRoutePointDown = { t: 0, x: 0, y: 0, key: "" };
                lastEdgeDown = { t: 0, x: 0, y: 0, id: "" };
                lastNameDown = { t: now, x: event.clientX, y: event.clientY, key: hit.key };
            } else if (hit.kind === "member") {
                lastBlankDown = { t: 0, x: 0, y: 0 };
                lastNameDown = { t: 0, x: 0, y: 0, key: "" };
                lastNoteDown = { t: 0, x: 0, y: 0, id: "" };
                lastRoutePointDown = { t: 0, x: 0, y: 0, key: "" };
                lastEdgeDown = { t: 0, x: 0, y: 0, id: "" };
                lastMemberDown = { t: now, x: event.clientX, y: event.clientY, key: hit.key };
            } else if (hit.kind === "note") {
                lastBlankDown = { t: 0, x: 0, y: 0 };
                lastNameDown = { t: 0, x: 0, y: 0, key: "" };
                lastMemberDown = { t: 0, x: 0, y: 0, key: "" };
                lastRoutePointDown = { t: 0, x: 0, y: 0, key: "" };
                lastEdgeDown = { t: 0, x: 0, y: 0, id: "" };
                lastNoteDown = { t: now, x: event.clientX, y: event.clientY, id: hit.id };
            } else if (hit.kind === "route-point") {
                lastBlankDown = { t: 0, x: 0, y: 0 };
                lastNameDown = { t: 0, x: 0, y: 0, key: "" };
                lastMemberDown = { t: 0, x: 0, y: 0, key: "" };
                lastNoteDown = { t: 0, x: 0, y: 0, id: "" };
                lastEdgeDown = { t: 0, x: 0, y: 0, id: "" };
                lastRoutePointDown = { t: now, x: event.clientX, y: event.clientY, key: hit.key };
            } else if (hit.kind === "edge") {
                lastBlankDown = { t: 0, x: 0, y: 0 };
                lastNameDown = { t: 0, x: 0, y: 0, key: "" };
                lastMemberDown = { t: 0, x: 0, y: 0, key: "" };
                lastNoteDown = { t: 0, x: 0, y: 0, id: "" };
                lastRoutePointDown = { t: 0, x: 0, y: 0, key: "" };
                lastEdgeDown = { t: now, x: event.clientX, y: event.clientY, id: hit.id };
            } else if (hit.kind === "blank") {
                lastNameDown = { t: 0, x: 0, y: 0, key: "" };
                lastMemberDown = { t: 0, x: 0, y: 0, key: "" };
                lastNoteDown = { t: 0, x: 0, y: 0, id: "" };
                lastRoutePointDown = { t: 0, x: 0, y: 0, key: "" };
                lastEdgeDown = { t: 0, x: 0, y: 0, id: "" };
                lastBlankDown = { t: now, x: event.clientX, y: event.clientY };
            } else {
                resetAllPointerTimers();
            }
            return;
        }
        const hit = classifyCanvasTarget(target, closest);
        if (hit.kind === "name") {
            resetBlankDown();
            lastMemberDown = { t: 0, x: 0, y: 0, key: "" };
            lastNoteDown = { t: 0, x: 0, y: 0, id: "" };
            lastRoutePointDown = { t: 0, x: 0, y: 0, key: "" };
            lastEdgeDown = { t: 0, x: 0, y: 0, id: "" };
            const prev = lastNameDown;
            if (prev.t !== 0 && prev.key === hit.key && sameSpot(prev, now, event.clientX, event.clientY)) {
                resetAllPointerTimers();
                event.preventDefault();
                event.stopPropagation();
                const parts = hit.key.split(":");
                const type: InlineRenameType = parts[0] === "pkg" ? "pkg" : "node";
                void openInlineRename(type, parts.slice(1).join(":"));
                return;
            }
            lastNameDown = { t: now, x: event.clientX, y: event.clientY, key: hit.key };
            return;
        }
        lastNameDown = { t: 0, x: 0, y: 0, key: "" };
        if (hit.kind === "member") {
            resetBlankDown();
            lastNoteDown = { t: 0, x: 0, y: 0, id: "" };
            lastRoutePointDown = { t: 0, x: 0, y: 0, key: "" };
            lastEdgeDown = { t: 0, x: 0, y: 0, id: "" };
            const prev = lastMemberDown;
            if (prev.t !== 0 && prev.key === hit.key && sameSpot(prev, now, event.clientX, event.clientY)) {
                resetAllPointerTimers();
                event.preventDefault();
                event.stopPropagation();
                const segments = hit.key.split("|");
                const nodeParts = segments[0].split(":");
                const nodeId = nodeParts.slice(1).join(":");
                const list: InlineMemberList = segments[1] === "methods" ? "methods" : "attributes";
                void openInlineMember(nodeId, list);
                return;
            }
            lastMemberDown = { t: now, x: event.clientX, y: event.clientY, key: hit.key };
            return;
        }
        lastMemberDown = { t: 0, x: 0, y: 0, key: "" };
        if (hit.kind === "note") {
            resetBlankDown();
            lastRoutePointDown = { t: 0, x: 0, y: 0, key: "" };
            lastEdgeDown = { t: 0, x: 0, y: 0, id: "" };
            const prev = lastNoteDown;
            if (prev.t !== 0 && prev.id === hit.id && sameSpot(prev, now, event.clientX, event.clientY)) {
                resetAllPointerTimers();
                event.preventDefault();
                event.stopPropagation();
                void openInlineNote(hit.id);
                return;
            }
            lastNoteDown = { t: now, x: event.clientX, y: event.clientY, id: hit.id };
            return;
        }
        lastNoteDown = { t: 0, x: 0, y: 0, id: "" };
        if (hit.kind === "route-point") {
            resetBlankDown();
            lastEdgeDown = { t: 0, x: 0, y: 0, id: "" };
            const prev = lastRoutePointDown;
            if (prev.t !== 0 && prev.key === hit.key && sameSpot(prev, now, event.clientX, event.clientY)) {
                resetAllPointerTimers();
                event.preventDefault();
                event.stopPropagation();
                const waypoints = model.layout?.relations?.[hit.relationId] ?? [];
                if (hit.index >= 0 && hit.index < waypoints.length) {
                    const remaining = removeRoutePoint(waypoints, hit.index);
                    // 0.9.0 §22.2.4 / AC-316: deleting a bend point while others remain keeps / marks
                    // "bend"; deleting the last one clears the route and returns the relation to "auto".
                    store.update((m) => {
                        commitRelationRoutePointDeletion(m, hit.relationId, remaining);
                    });
                    showToast(t(remaining.length === 0 ? "toastRelationRouteReset" : "toastRoutePointDeleted"));
                    selection = { type: "relation", id: hit.relationId };
                }
                return;
            }
            lastRoutePointDown = { t: now, x: event.clientX, y: event.clientY, key: hit.key };
            return;
        }
        lastRoutePointDown = { t: 0, x: 0, y: 0, key: "" };
        if (hit.kind === "edge") {
            resetBlankDown();
            if (canvasDragging) {
                // Never trigger while a drag is in flight; the drag commit clears the timer as well.
                lastEdgeDown = { t: 0, x: 0, y: 0, id: "" };
                return;
            }
            const prev = lastEdgeDown;
            if (prev.t !== 0 && prev.id === hit.id && sameSpot(prev, now, event.clientX, event.clientY)) {
                resetAllPointerTimers();
                event.preventDefault();
                event.stopPropagation();
                void openKindMenu(hit.id, event.clientX, event.clientY);
                return;
            }
            lastEdgeDown = { t: now, x: event.clientX, y: event.clientY, id: hit.id };
            if (kindMenu && kindMenu.relationId !== hit.id) {
                // Pressing another relation closes the old picker; the press still selects that relation.
                closeKindMenu();
            }
            return;
        }
        lastEdgeDown = { t: 0, x: 0, y: 0, id: "" };
        if (hit.kind === "excluded") {
            resetBlankDown();
            return;
        }
        const prev = lastBlankDown;
        if (sameSpot(prev, now, event.clientX, event.clientY)) {
            resetAllPointerTimers();
            event.preventDefault();
            event.stopPropagation();
            openCreateMenuAt(event.clientX, event.clientY);
            return;
        }
        lastBlankDown = { t: now, x: event.clientX, y: event.clientY };
    }

    // ---- Inline rename lifecycle (v0.2.0 §10.9 / AC-84–91) ----

    async function openInlineRename(type: InlineRenameType, id: string): Promise<void> {
        if (confirmState || exportState || helpOpen || renameUi || memberUi) {
            return;
        }
        const item = type === "node" ? model.classifiers.find((classifier) => classifier.id === id) : model.packages.find((pkg) => pkg.id === id);
        if (!item) {
            return;
        }
        closeCreateMenu();
        closeKindMenu();
        resetAllPointerTimers();
        exitNotePick();
        selection = type === "node" ? { type: "classifier", id } : { type: "package", id };
        renameError = false;
        renameUi = { type, id, original: item.name ?? "" };
        await tick();
        if (!renameUi || !renameInputEl) {
            return;
        }
        renameInputEl.value = item.name ?? "";
        renameInputEl.focus();
        try {
            renameInputEl.select();
        } catch {
            // select() is optional
        }
    }

    function closeRenameUi(): void {
        renameUi = null;
        renameError = false;
    }

    function triggerRenameShake(): void {
        const wrap = renameWrapEl;
        if (!wrap) {
            return;
        }
        wrap.classList.remove("shake");
        void wrap.offsetWidth;
        wrap.classList.add("shake");
    }

    function onRenameInputEvent(): void {
        if (!renameUi) {
            return;
        }
        if (renameError && (renameInputEl?.value ?? "").trim() !== "") {
            renameError = false;
        }
    }

    /**
     * Commits the rename input. Enter (`fromBlur = false`): empty → red border + shake + bubble,
     * keep editing focused; non-empty → trim, truncate to 40, write to the store only when changed.
     * Blur (`fromBlur = true`): empty → cancel + toast「名称不能为空」; non-empty → same commit rules.
     */
    function commitRename(fromBlur: boolean): void {
        const r = renameUi;
        if (!r) {
            return;
        }
        const input = renameInputEl;
        let value = (input?.value ?? "").trim();
        if (value === "") {
            if (fromBlur) {
                closeRenameUi();
                showToast(t("nameRequired"), 2600);
                return;
            }
            renameError = true;
            triggerRenameShake();
            input?.focus();
            return;
        }
        if (Array.from(value).length > RENAME_MAX) {
            value = Array.from(value).slice(0, RENAME_MAX).join("");
        }
        const type = r.type;
        const id = r.id;
        const originalTrimmed = r.original.trim();
        closeRenameUi();
        if (value === originalTrimmed) {
            return; // unchanged (incl. trim-equal) → no write, no save
        }
        // v1.8 §17.8: a longer name can grow the box / package → default-mode avoidance (active = the renamed shape).
        afterEdit(
            (m) => {
                if (type === "node") {
                    const classifier = m.classifiers.find((item) => item.id === id);
                    if (classifier) {
                        classifier.name = value;
                    }
                } else {
                    const pkg = m.packages.find((item) => item.id === id);
                    if (pkg) {
                        pkg.name = value;
                    }
                }
            },
            [type === "node" ? `node:${id}` : `pkg:${id}`]
        );
    }

    function onRenameKeyDown(event: KeyboardEvent): void {
        if (!renameUi) {
            return;
        }
        if (event.isComposing || event.keyCode === 229) {
            return; // IME composition: Enter / Esc belong to the input method
        }
        if (event.key === "Enter") {
            event.preventDefault();
            event.stopPropagation();
            commitRename(false);
        } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            closeRenameUi();
        } else if (event.key === "F2") {
            event.preventDefault();
            event.stopPropagation();
            try {
                renameInputEl?.select();
            } catch {
                // select() is optional
            }
        }
    }

    function onRenameBlur(): void {
        if (!renameUi) {
            return;
        }
        commitRename(true);
    }

    // ---- Inline member add lifecycle (v0.2.0 §10.11 / AC-98–103) ----

    async function openInlineMember(nodeId: string, list: InlineMemberList): Promise<void> {
        if (confirmState || exportState || helpOpen || renameUi || memberUi) {
            return;
        }
        const classifier = model.classifiers.find((item) => item.id === nodeId);
        if (!classifier) {
            return;
        }
        closeCreateMenu();
        closeKindMenu();
        resetAllPointerTimers();
        exitNotePick();
        if (!(selection?.type === "classifier" && selection.id === nodeId)) {
            selection = { type: "classifier", id: nodeId };
        }
        memberUi = { nodeId, list, committed: [] };
        await tick();
        if (!memberUi || !memberInputEl) {
            return;
        }
        memberInputEl.value = "";
        memberInputEl.focus();
    }

    /**
     * Ends member editing: removes the placeholder row and persists every line committed with Enter
     * (plus the current input when `commitCurrent` — the blur rule — and it is non-empty) in ONE
     * store update, so the save fires once when the editor closes. Esc / empty Enter leave
     * `commitCurrent` false (already-committed lines are kept).
     */
    function finishMemberEdit(options: { commitCurrent?: boolean } = {}): void {
        const mu = memberUi;
        if (!mu) {
            return;
        }
        const current = (memberInputEl?.value ?? "").trim();
        const lines = [...mu.committed];
        if (options.commitCurrent && current !== "") {
            lines.push(current);
        }
        memberUi = null;
        if (lines.length === 0) {
            return;
        }
        // v1.8 §17.8: inline member rows can grow the box → default-mode avoidance (active = the edited node).
        afterEdit((m) => {
            addMemberLines(m, mu.nodeId, mu.list, lines);
        }, [`node:${mu.nodeId}`]);
    }

    function onMemberKeyDown(event: KeyboardEvent): void {
        if (!memberUi) {
            return;
        }
        if (event.isComposing || event.keyCode === 229) {
            return; // IME composition: Enter / Esc belong to the input method
        }
        if (event.key === "Enter") {
            event.preventDefault();
            event.stopPropagation();
            const text = (memberInputEl?.value ?? "").trim();
            if (text === "") {
                finishMemberEdit();
                return;
            }
            memberUi.committed = [...memberUi.committed, text];
            if (memberInputEl) {
                memberInputEl.value = "";
            }
        } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            finishMemberEdit();
        }
    }

    function onMemberBlur(): void {
        if (!memberUi) {
            return;
        }
        finishMemberEdit({ commitCurrent: true });
    }

    // ---- Inline note edit lifecycle (v1.5 §11.4) ----

    async function openInlineNote(id: string): Promise<void> {
        if (confirmState || exportState || helpOpen || renameUi || memberUi || noteUi) {
            return;
        }
        const note = (model.notes ?? []).find((item) => item.id === id);
        if (!note) {
            return;
        }
        closeCreateMenu();
        closeKindMenu();
        resetAllPointerTimers();
        exitNotePick();
        selection = { type: "note", id };
        noteError = false;
        noteUi = { id, original: note.text ?? "" };
        await tick();
        if (!noteUi || !noteInputEl) {
            return;
        }
        noteInputEl.value = note.text ?? "";
        noteInputEl.focus();
        try {
            noteInputEl.select();
        } catch {
            // select() is optional
        }
    }

    function closeNoteUi(): void {
        noteUi = null;
        noteError = false;
    }

    function triggerNoteShake(): void {
        const wrap = noteWrapEl;
        if (!wrap) {
            return;
        }
        wrap.classList.remove("shake");
        void wrap.offsetWidth;
        wrap.classList.add("shake");
    }

    function onNoteInputEvent(): void {
        if (!noteUi) {
            return;
        }
        if (noteError && (noteInputEl?.value ?? "").trim() !== "") {
            noteError = false;
        }
    }

    /**
     * Commits the inline note input (v1.5 §11.4). Enter: empty → red border + shake + bubble, keep
     * editing focused; non-empty → trim, truncate to 200 code points, write only when changed.
     * Blur: empty → cancel + toast「备注内容不能为空」; non-empty → same commit rules.
     */
    function commitNote(fromBlur: boolean): void {
        const nu = noteUi;
        if (!nu) {
            return;
        }
        const input = noteInputEl;
        let value = (input?.value ?? "").trim();
        if (value === "") {
            if (fromBlur) {
                closeNoteUi();
                showToast(t("noteRequired"), 2600);
                return;
            }
            noteError = true;
            triggerNoteShake();
            input?.focus();
            return;
        }
        if (Array.from(value).length > NOTE_MAX) {
            value = Array.from(value).slice(0, NOTE_MAX).join("");
        }
        const id = nu.id;
        const originalTrimmed = nu.original.trim();
        closeNoteUi();
        if (value === originalTrimmed) {
            return; // unchanged (incl. trim-equal) → no write, no save
        }
        store.update((m) => {
            updateNote(m, id, value);
        });
    }

    function onNoteKeyDown(event: KeyboardEvent): void {
        if (!noteUi) {
            return;
        }
        if (event.isComposing || event.keyCode === 229) {
            return; // IME composition: Enter / Esc belong to the input method
        }
        if (event.key === "Enter") {
            event.preventDefault();
            event.stopPropagation();
            commitNote(false);
        } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            closeNoteUi();
        } else if (event.key === "F2") {
            event.preventDefault();
            event.stopPropagation();
            try {
                noteInputEl?.select();
            } catch {
                // select() is optional
            }
        }
    }

    function onNoteBlur(): void {
        if (!noteUi) {
            return;
        }
        commitNote(true);
    }

    /** Called on the first canvas pointerdown outside an open inline editor (blur-like commit / close). */
    function finishActiveInlineEditorFromCanvas(): void {
        if (renameUi) {
            commitRename(true);
            return;
        }
        if (memberUi) {
            finishMemberEdit({ commitCurrent: true });
            return;
        }
        if (noteUi) {
            commitNote(true);
        }
    }

    /**
     * v0.2.0 §10.9 / §10.11 + v1.5 §11.4: called before actions that replace / clear / reset the
     * model (load sample, clear model, reset layout, and project switches): the uncommitted current
     * rename / member row / note edit is discarded, while rows already committed with Enter are kept.
     */
    function discardInlineEdits(): void {
        if (renameUi) {
            closeRenameUi();
        }
        if (noteUi) {
            closeNoteUi();
        }
        if (memberUi) {
            const mu = memberUi;
            const committed = [...mu.committed];
            memberUi = null;
            if (committed.length > 0) {
                afterEdit((m) => {
                    addMemberLines(m, mu.nodeId, mu.list, committed);
                }, [`node:${mu.nodeId}`]);
            }
        }
    }

    function onCreateMenuKeyDown(event: KeyboardEvent): void {
        if (!createMenu) {
            return;
        }
        // Keys inside the menu never leak to the global canvas shortcuts.
        event.stopPropagation();
        if (event.key === "Escape") {
            event.preventDefault();
            closeCreateMenu();
            return;
        }
        // v0.9.0 §22.3.5 (B4): greyed-out items (aria-disabled, full note limit) are skipped by keyboard navigation.
        const items = Array.from(createMenuEl?.querySelectorAll<HTMLButtonElement>('.uml-create-item:not([aria-disabled="true"])') ?? []);
        if (items.length === 0) {
            return;
        }
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        if (event.key === "ArrowDown") {
            event.preventDefault();
            items[(index + 1) % items.length].focus();
        } else if (event.key === "ArrowUp") {
            event.preventDefault();
            items[(index - 1 + items.length) % items.length].focus();
        } else if (event.key === "Enter") {
            event.preventDefault();
            const item = index >= 0 ? items[index] : items[0];
            const kind = item.getAttribute("data-create");
            if (createMenu.view === "usecase") {
                if (kind === "actor" || kind === "usecase" || kind === "boundary") {
                    createUcFromMenu(kind);
                }
            } else if (kind === "class" || kind === "interface" || kind === "pkg") {
                createFromMenu(kind);
            } else if (kind === "note") {
                chooseNoteFromCreateMenu();
            }
        }
    }

    /** Creates the chosen element at the deterministic free spot near the double-click point (§10.2). */
    function createFromMenu(kind: "class" | "interface" | "pkg"): void {
        const cm = createMenu;
        if (!cm) {
            return;
        }
        createMenu = null;
        createMenuSize = { w: 0, h: 0 };
        const lang = english ? "en" : "zh";
        const lay = computeClassLayout(model, lang);
        const targetBox = cm.pkgId !== null && lay.pkgBoxes[cm.pkgId] ? lay.pkgBoxes[cm.pkgId] : null;
        const pkgId = targetBox ? cm.pkgId : null;
        const P = { x: cm.vx, y: cm.vy };
        const sh = lay.shift;
        const clampRel = (value: number, min: number): number => Math.max(min, Math.min(100000, Math.round(value)));
        const clampAbs = (value: number): number => Math.max(-100000, Math.min(100000, Math.round(value)));
        if (kind === "class" || kind === "interface") {
            const name = kind === "interface" ? t("newInterfaceName") : t("newClassName");
            const spot = findFreeSpot(model, lang, { kind, name }, P, pkgId);
            const created: { id: string } = { id: "" };
            // v1.8 §17.4 #5: findFreeSpot stays the placement rule (manual override at the free spot);
            // a default-mode pass afterwards is normally a no-op and only resolves abnormal conflicts.
            afterEdit(
                (m) => {
                    const node = addClassifier(m, kind, pkgId, name);
                    if (!node) {
                        return;
                    }
                    created.id = node.id;
                    if (pkgId !== null && targetBox) {
                        setClassifierLayoutOverride(m, node.id, {
                            x: clampRel(spot.x - targetBox.x, CLASS_GEOM.PKG_PAD),
                            y: clampRel(spot.y - targetBox.y, CLASS_GEOM.PKG_TAB_H + CLASS_GEOM.PKG_PAD_TOP)
                        });
                    } else {
                        setClassifierLayoutOverride(m, node.id, { x: clampAbs(spot.x - sh.x), y: clampAbs(spot.y - sh.y) });
                    }
                },
                () => (created.id === "" ? null : [`node:${created.id}`])
            );
            if (created.id === "") {
                return;
            }
            selection = { type: "classifier", id: created.id };
            void focusFormName("classifier");
            return;
        }
        const name = t("newPackageName");
        const spot = findFreeSpot(model, lang, { kind: "pkg", name }, P, pkgId);
        const created: { id: string } = { id: "" };
        afterEdit(
            (m) => {
                const pkg = addPackage(m, pkgId, name);
                if (!pkg) {
                    return;
                }
                created.id = pkg.id;
                if (pkgId !== null && targetBox) {
                    setPackageLayoutOverride(m, pkg.id, {
                        x: clampRel(spot.x - targetBox.x, CLASS_GEOM.PKG_PAD),
                        y: clampRel(spot.y - targetBox.y, CLASS_GEOM.PKG_TAB_H + CLASS_GEOM.PKG_PAD_TOP)
                    });
                } else {
                    setPackageLayoutOverride(m, pkg.id, { x: clampAbs(spot.x - sh.x), y: clampAbs(spot.y - sh.y) });
                }
            },
            () => (created.id === "" ? null : [`pkg:${created.id}`])
        );
        if (created.id === "") {
            return;
        }
        selection = { type: "package", id: created.id };
        void focusFormName("package");
    }

    // ---- v1.10 §20.5.4 / §20.7: use case diagram actions ----

    /** Display name of a use case shape in the given model (localized placeholder when blank). */
    function ucShapeName(source: Model, type: "actor" | "usecase" | "boundary", id: string): string {
        if (type === "actor") {
            const actor = findActor(source, id);
            return actor ? actorTreeName(actor) : "";
        }
        if (type === "usecase") {
            const node = findUseCase(source, id);
            return node ? useCaseTreeName(node) : "";
        }
        const boundary = findBoundary(source, id);
        return boundary ? boundaryTreeName(boundary) : "";
    }

    /** Runs the D1 use case overlap solver inside the same store update; returns the moved keys. */
    function applyUcAvoid(m: Model, active: readonly string[] | null): string[] {
        if (!m.useCase) {
            return [];
        }
        const result = legalizeUseCase(m.useCase, active);
        if (result.count > 0) {
            m.useCase = result.useCase;
        }
        return result.moved.map((entry) => entry.key);
    }

    /**
     * Use case commit-layer wrapper (§20.5.3, Demo `afterUcEdit`): runs `mutate` on the draft, then the
     * use case solver with `active` (null = default mode) inside ONE store update. Shows the standalone
     * avoidance toast unless `opts.toast === false`; returns the moved keys / suffix for merged toasts.
     */
    function afterUcEdit(mutate: (m: Model) => void, active: EditActive = null, opts: { toast?: boolean; coalesce?: string } = {}): EditOutcome {
        const outcome: EditOutcome = { moved: [], toast: "", suffix: "" };
        store.update(
            (m) => {
                mutate(m);
                const resolved = typeof active === "function" ? active(m) : active;
                const keys = applyUcAvoid(m, resolved);
                outcome.moved = keys;
                if (keys.length > 0) {
                    outcome.toast = avoidToastText(m, keys);
                    outcome.suffix = avoidSuffixText(m, keys);
                }
            },
            opts.coalesce !== undefined ? { coalesce: opts.coalesce } : undefined
        );
        if (opts.toast !== false && outcome.toast !== "") {
            showToast(outcome.toast, 2800);
        }
        return outcome;
    }

    function createUcFromMenu(kind: "actor" | "usecase" | "boundary"): void {
        const cm = createMenu;
        if (!cm) {
            return;
        }
        closeCreateMenu();
        if (kind === "actor") {
            createUcActor();
            return;
        }
        if (kind === "usecase") {
            createUcUseCase(cm.boundaryId, { x: cm.vx, y: cm.vy });
            return;
        }
        createUcBoundary();
    }

    function createUcActor(): void {
        const box: { id: string } = { id: "" };
        store.update((m) => {
            const actor = addActor(m);
            box.id = actor.id;
            applyUcAvoid(m, [`actor:${actor.id}`]);
        });
        if (box.id === "") {
            return;
        }
        ucSelection = { type: "actor", id: box.id };
        void focusFormName("uc");
        showToast(t("toastUcCreatedActor"));
    }

    function createUcBoundary(): void {
        const box: { id: string } = { id: "" };
        store.update((m) => {
            const boundary = addBoundary(m);
            box.id = boundary.id;
        });
        if (box.id === "") {
            return;
        }
        ucSelection = { type: "boundary", id: box.id };
        void focusFormName("uc");
        showToast(t("toastUcCreatedBoundary"));
    }

    /**
     * Creates a use case. With `at` (double-click blank) the raw landing spot is centred on the
     * pointer (clamped ≥ 0); without it, inside a boundary the use case lands at the boundary's
     * bottom-left inner corner, otherwise the automatic layout places it. The active-shape solver
     * then moves it out of any overlap (silently — the creation toast does not mention avoidance).
     * `toastStyle: "here"` is the boundary-form 「在此边界中新建」 button (its own toast wording).
     */
    function createUcUseCase(boundaryId: string | null, at?: { x: number; y: number }, toastStyle: "default" | "here" = "default"): void {
        const box: { id: string } = { id: "" };
        store.update((m) => {
            const before = computeUseCaseLayout(m.useCase);
            const sh = before.shift;
            const node = addUseCase(m, boundaryId, "新用例");
            if (!node) {
                return;
            }
            box.id = node.id;
            const size = ucUseCaseBox(useCaseDisplayName(node));
            let spot: { x: number; y: number } | null = null;
            if (at) {
                spot = {
                    x: Math.max(0, Math.round(at.x - sh.x - size.w / 2)),
                    y: Math.max(0, Math.round(at.y - sh.y - size.h / 2))
                };
            } else if (boundaryId) {
                const bb = before.boundaryBoxes[boundaryId];
                if (bb) {
                    spot = {
                        x: Math.max(0, Math.round(bb.x - sh.x + UC_GEOM.BND_PAD)),
                        y: Math.max(0, Math.round(bb.y - sh.y + bb.h - UC_GEOM.BND_PAD - size.h))
                    };
                }
            }
            if (spot) {
                setUseCaseLayoutOverride(m, "usecase", node.id, spot.x, spot.y);
            }
            applyUcAvoid(m, [`usecase:${node.id}`]);
        });
        if (box.id === "") {
            return;
        }
        ucSelection = { type: "usecase", id: box.id };
        void focusFormName("uc");
        const after = store.getState().file.model;
        const boundary = boundaryId ? findBoundary(after, boundaryId) : undefined;
        if (boundary && toastStyle === "here") {
            showToast(tf("toastUcCreatedUseCaseHere", { boundary: boundaryTreeName(boundary) }));
        } else {
            showToast(boundary ? tf("toastUcCreatedUseCaseIn", { boundary: boundaryTreeName(boundary) }) : t("toastUcCreatedUseCase"));
        }
    }

    function ucContextBoundaryId(): string | null {
        if (ucSelection?.type === "boundary") {
            return ucSelection.id;
        }
        if (ucSelection?.type === "usecase") {
            const node = selectedUcUseCase;
            return node ? node.boundaryId : null;
        }
        return null;
    }

    function onAddUcActor(): void {
        createUcActor();
    }
    function onAddUcUseCase(): void {
        createUcUseCase(ucContextBoundaryId());
    }
    function onAddUcBoundary(): void {
        createUcBoundary();
    }
    /** Boundary form 「在此边界中新建」 → ＋ 用例. */
    function onAddUcUseCaseHere(boundaryId: string): void {
        createUcUseCase(boundaryId, undefined, "here");
    }

    /**
     * Actor / use case 「复制」(§20.6 / AC-268): the copy is inserted right after the original and
     * selected; the overlap solver runs with the copy as the active shape. Conflicts → the copy
     * yields to the nearest free spot and the toast spells out the avoidance (`toastUcDuplicatedAvoid`).
     */
    function onUcDuplicate(kind: "actor" | "usecase", id: string): void {
        const box: { id: string } = { id: "" };
        const options = english ? { suffix: t("duplicateSuffix"), unnamed: t("duplicateBase") } : undefined;
        const keyKind = kind === "actor" ? "actor" : "usecase";
        const outcome = afterUcEdit(
            (m) => {
                const copy = kind === "actor" ? duplicateActor(m, id, undefined, options) : duplicateUseCase(m, id, undefined, options);
                if (copy) {
                    box.id = copy.id;
                }
            },
            () => (box.id === "" ? null : [`${keyKind}:${box.id}`]),
            { toast: false }
        );
        if (box.id === "") {
            return;
        }
        ucSelection = { type: kind, id: box.id };
        if (outcome.moved.length > 0) {
            showToast(tf("toastUcDuplicatedAvoid", { names: avoidNamesText(store.getState().file.model, outcome.moved) }), 3200);
        } else {
            showToast(t("toastDuplicated"));
        }
    }

    /** Canvas drag release: write override (+ boundary change), settle overlap, toast (§20.5.2 / §20.5.3). */
    function onUcMoveCommit(commit: UcMoveCommit): void {
        const { type, id, x, y, targetBoundaryId, startBoundaryId } = commit;
        const moved: { keys: string[] } = { keys: [] };
        store.update((m) => {
            setUseCaseLayoutOverride(m, type, id, x, y);
            if (type === "usecase" && targetBoundaryId !== startBoundaryId) {
                setUseCaseBoundary(m, id, targetBoundaryId);
            }
            moved.keys = applyUcAvoid(m, [`${type}:${id}`]);
        });
        const after = store.getState().file.model;
        const name = ucShapeName(after, type, id);
        const suffix = moved.keys.length > 0 ? avoidSuffixText(after, moved.keys) : "";
        if (type === "usecase" && targetBoundaryId !== startBoundaryId) {
            if (targetBoundaryId) {
                const boundary = findBoundary(after, targetBoundaryId);
                showToast(appendAvoidSuffix(tf("toastUcMovedIn", { boundary: boundary ? boundaryTreeName(boundary) : "" }), suffix), 3200);
            } else {
                showToast(appendAvoidSuffix(t("toastUcMovedOut"), suffix), 3200);
            }
            return;
        }
        showToast(appendAvoidSuffix(tf("toastNodeMoved", { name }), suffix), 3400);
    }

    /**
     * Boundary drag / resize release (v1.12 §21.3.4 / §21.3.5, AC-298 / AC-301; task #110 D3).
     * Everything is written in ONE store update (rev +1):
     * - pins: every other still-automatic shape — other automatic boundaries, automatic actors,
     *   automatic unassigned use cases — is frozen at its drag-start snapshot position as an
     *   ordinary manual override (from `commit.startLayout`; already manual shapes stay untouched);
     * - the boundary override itself (`{x, y}` on move, keeping its existing w/h; `{x, y, w, h}` on resize);
     * - the boundary's manual member overrides translated by the same origin delta;
     * - the overlap solver: move → the dragged boundary yields whole-package (`boundary:<id>` active);
     *   resize → push mode (`pushBoundary`) so the active boundary keeps its new size and pressed
     *   shapes yield (actors / unassigned use cases to the nearest spot, other boundaries whole-package).
     * After the commit the whole diagram may shift (dragged past the left / top edge): the canvas
     * scroll is compensated once. Cancelled / sub-threshold drags never reach this function.
     */
    function onUcBoundaryCommit(commit: UcBoundaryCommit): void {
        const { kind, id, x, y, w, h, startLayout } = commit;
        if (!model.useCase?.boundaries.some((item) => item.id === id)) {
            return;
        }
        const startBox = startLayout.boundaryBoxes[id];
        const startRaw = startBox
            ? { x: Math.round(startBox.x - startLayout.shift.x), y: Math.round(startBox.y - startLayout.shift.y) }
            : { x, y };
        const delta = { x: x - startRaw.x, y: y - startRaw.y };
        const pinnedAuto = new Set<string>();
        const moved: { keys: string[] } = { keys: [] };
        const scrollStart = { left: scrollEl?.scrollLeft ?? 0, top: scrollEl?.scrollTop ?? 0 };
        store.update((m) => {
            const uc = m.useCase;
            if (!uc) {
                return;
            }
            // Pins (§21.3.4): other automatic shapes freeze at their drag-start positions.
            for (const boundary of uc.boundaries) {
                if (boundary.id === id || getUseCaseBoundaryLayoutOverride(m, boundary.id)) {
                    continue;
                }
                const box = startLayout.boundaryBoxes[boundary.id];
                if (!box) {
                    continue;
                }
                setUseCaseBoundaryLayoutOverride(m, boundary.id, {
                    x: Math.round(box.x - startLayout.shift.x),
                    y: Math.round(box.y - startLayout.shift.y)
                });
                pinnedAuto.add(boundary.id);
            }
            for (const actor of uc.actors) {
                if (getUseCaseLayoutOverride(m, "actor", actor.id)) {
                    continue;
                }
                const box = startLayout.actorBoxes[actor.id];
                if (!box) {
                    continue;
                }
                setUseCaseLayoutOverride(m, "actor", actor.id, Math.round(box.x - startLayout.shift.x), Math.round(box.y - startLayout.shift.y));
            }
            for (const node of uc.useCases) {
                if (node.boundaryId || getUseCaseLayoutOverride(m, "usecase", node.id)) {
                    continue;
                }
                const box = startLayout.ucBoxes[node.id];
                if (!box) {
                    continue;
                }
                setUseCaseLayoutOverride(m, "usecase", node.id, Math.round(box.x - startLayout.shift.x), Math.round(box.y - startLayout.shift.y));
            }
            // Manual members of the boundary move with its origin by the same delta.
            for (const node of uc.useCases) {
                if (node.boundaryId !== id) {
                    continue;
                }
                const ov = getUseCaseLayoutOverride(m, "usecase", node.id);
                if (ov) {
                    setUseCaseLayoutOverride(m, "usecase", node.id, ov.x + delta.x, ov.y + delta.y);
                }
            }
            // The boundary override: move keeps the existing w / h (carried by the canvas); resize writes the new size.
            setUseCaseBoundaryLayoutOverride(m, id, { x, y, w, h });
            // Solver in the same store update: move → active boundary yields whole; resize → push mode.
            const result =
                kind === "resize"
                    ? legalizeUseCase(m.useCase, null, { pushBoundary: id, pinnedAuto })
                    : legalizeUseCase(m.useCase, [`boundary:${id}`], { pinnedAuto });
            if (result.count > 0) {
                m.useCase = result.useCase;
            }
            moved.keys = result.moved.map((entry) => entry.key);
        });
        const after = store.getState().file.model;
        const suffix = moved.keys.length > 0 ? avoidSuffixText(after, moved.keys) : "";
        if (kind === "move" && scrollEl) {
            // Dragging past the left / top edge normalises the whole diagram on release: compensate the scroll once.
            const nextShift = computeUseCaseLayout(after.useCase).shift;
            const exL = (nextShift.x - startLayout.shift.x) * zoom;
            const exT = (nextShift.y - startLayout.shift.y) * zoom;
            if (exL !== 0 || exT !== 0) {
                const targetLeft = scrollStart.left + exL;
                const targetTop = scrollStart.top + exT;
                void tick().then(() => {
                    if (scrollEl) {
                        scrollEl.scrollLeft = targetLeft;
                        scrollEl.scrollTop = targetTop;
                    }
                });
            }
        }
        const boundary = findBoundary(after, id);
        const name = boundary ? boundaryTreeName(boundary) : "";
        if (kind === "move") {
            showToast(appendAvoidSuffix(tf("toastUcBoundaryMoved", { name }), suffix), 3400);
        } else {
            showToast(appendAvoidSuffix(tf("toastUcBoundaryResized", { name, w: w ?? 0, h: h ?? 0 }), suffix), 3200);
        }
    }

    /** ＋ handle link release: create the relation through the shared §20.1.2 rules and report per kind. */
    function onUcLinkCreated(link: UcLinkCreated): void {
        const box: { id: string } = { id: "" };
        store.update((m) => {
            const result = addUseCaseRelation(m, { kind: link.kind, fromId: link.fromId, toId: link.toId, label: "" });
            if (result.ok) {
                box.id = result.relation.id;
            }
        });
        if (box.id === "") {
            return;
        }
        ucSelection = { type: "relation", id: box.id };
        const uc = store.getState().file.model.useCase;
        const fromName = ucNodeTreeName(uc, link.fromId);
        const toName = ucNodeTreeName(uc, link.toId);
        if (link.kind === "ASSOCIATION") {
            showToast(tf("toastUcLinkAssociation", { from: fromName, to: toName }), 3200);
        } else if (link.kind === "GENERALIZATION") {
            showToast(tf("toastUcLinkGeneralization", { from: fromName, to: toName }), 3000);
        } else {
            showToast(tf("toastUcLinkInclude", { from: fromName, to: toName }), 3200);
        }
    }

    /** Inline rename commit from the canvas: write the name, settle size-change overlaps, toast avoidance. */
    function onUcRenameCommit(type: "actor" | "usecase" | "boundary", id: string, name: string): void {
        const moved: { keys: string[] } = { keys: [] };
        store.update((m) => {
            if (type === "actor") {
                setActorName(m, id, name);
            } else if (type === "usecase") {
                setUseCaseName(m, id, name);
            } else {
                setBoundaryName(m, id, name);
            }
            moved.keys = applyUcAvoid(m, type === "boundary" ? null : [`${type}:${id}`]);
        });
        if (moved.keys.length > 0) {
            showToast(avoidToastText(store.getState().file.model, moved.keys), 2800);
        }
    }

    function openDeleteConfirmLine(kind: "actor" | "usecase", id: string): void {
        const actor = kind === "actor" ? findActor(model, id) : undefined;
        const node = kind === "usecase" ? findUseCase(model, id) : undefined;
        const name = actor ? actorTreeName(actor) : node ? useCaseTreeName(node) : "";
        if (!name && !actor && !node) {
            return;
        }
        const n = useCaseRelationCountForNode(model, id);
        const lines = [tf(kind === "actor" ? "deleteUcActorQuestion" : "deleteUcUseCaseQuestion", { name })];
        if (n > 0) {
            lines.push(tf("deleteClassifierImpact", { n }));
        }
        askConfirm(kind === "actor" ? t("deleteUcActorTitle") : t("deleteUcUseCaseTitle"), lines, () => {
            store.update((m) => {
                if (kind === "actor") {
                    deleteActor(m, id);
                } else {
                    deleteUseCase(m, id);
                }
            });
            if (ucSelection && ucSelection.id === id) {
                ucSelection = null;
            }
            showToast(kind === "actor" ? t("toastUcDeletedActor") : t("toastUcDeletedUseCase"));
        });
    }

    function openDeleteBoundaryConfirm(id: string): void {
        const boundary = findBoundary(model, id);
        if (!boundary) {
            return;
        }
        const n = boundaryUseCaseCount(model, id);
        const lines = [tf("deleteUcBoundaryQuestion", { name: boundaryTreeName(boundary) })];
        if (n > 0) {
            lines.push(tf("deleteUcBoundaryImpact", { n }));
        }
        askConfirm(t("deleteUcBoundaryTitle"), lines, () => {
            store.update((m) => {
                deleteBoundary(m, id);
            });
            if (ucSelection && ucSelection.id === id) {
                ucSelection = null;
            }
            showToast(t("toastUcDeletedBoundary"));
        });
    }

    function openDeleteRelationConfirm(id: string): void {
        const relation = findUseCaseRelation(model, id);
        if (!relation) {
            return;
        }
        const uc = model.useCase;
        const lines = [
            tf("deleteRelationQuestion", {
                kind: ucRelShort(relation.kind),
                from: ucNodeTreeName(uc, relation.fromId),
                to: ucNodeTreeName(uc, relation.toId)
            })
        ];
        askConfirm(t("deleteRelationTitle"), lines, () => {
            store.update((m) => {
                deleteUseCaseRelation(m, id);
            });
            if (ucSelection && ucSelection.id === id) {
                ucSelection = null;
            }
            showToast(t("toastDeletedRelation"));
        });
    }

    function requestDeleteUcSelected(): boolean {
        const sel = ucSelection;
        if (!sel) {
            return false;
        }
        if (sel.type === "actor") {
            if (!findActor(model, sel.id)) {
                return false;
            }
            openDeleteConfirmLine("actor", sel.id);
            return true;
        }
        if (sel.type === "usecase") {
            if (!findUseCase(model, sel.id)) {
                return false;
            }
            openDeleteConfirmLine("usecase", sel.id);
            return true;
        }
        if (sel.type === "boundary") {
            if (!findBoundary(model, sel.id)) {
                return false;
            }
            openDeleteBoundaryConfirm(sel.id);
            return true;
        }
        if (!findUseCaseRelation(model, sel.id)) {
            return false;
        }
        openDeleteRelationConfirm(sel.id);
        return true;
    }

    // ---- v1.17 §25.2 / §25.5 / §25.8 (0.12.0): sequence actions ----

    /** Sequence commit wrapper: every sequence edit goes through store.update (= one undo step). */
    const seqCommit = (mutate: (m: Model) => void, _active: EditActive = null, opts: { toast?: boolean; coalesce?: string } = {}): EditOutcome => {
        store.update(mutate, opts.coalesce !== undefined ? { coalesce: opts.coalesce } : undefined);
        return { moved: [], toast: "", suffix: "" };
    };

    function focusSeqFormField(target: "diagram" | "participant" | "message" | "note"): void {
        seqFocusTarget = target;
        void tick().then(() => {
            if (seqFocusTarget !== target) {
                return;
            }
            if (target === "diagram") {
                seqFormRef?.focusName?.();
            } else if (target === "participant") {
                seqFormRef?.focusParticipantName?.();
            } else if (target === "message") {
                seqFormRef?.focusLabel?.();
            } else {
                seqFormRef?.focusNoteText?.();
            }
        });
    }

    /** Active sequence diagram id for edits: the resolved diagram (falls back to the first). */
    function currentSeqId(): string | null {
        return activeSeqDiagram?.id ?? null;
    }

    // ---- 0.13.0 §26.3–§26.4 (AC-482–499): sequence canvas interaction callbacks ----

    /** AC-482–485: draft commit from the inline editor → one store.update (one undo step), select the new message, toast. */
    function onSeqCreateMessage(input: { kind: "sync" | "async" | "reply"; fromId: string; toId: string; label: string; index: number }): void {
        const diagramId = currentSeqId();
        if (diagramId === null) {
            return;
        }
        const box: { id: string } = { id: "" };
        store.update((m) => {
            const created = addSeqMessage(m, diagramId, { kind: input.kind, fromId: input.fromId, toId: input.toId, label: input.label }, undefined, input.index);
            if (created) {
                box.id = created.id;
            }
        });
        if (box.id === "") {
            return;
        }
        seqSelection = { type: "seqMessage", id: box.id };
        seqMultiSelection = null;
        seqFocusTarget = null;
        showToast(tf("seqCreatedMessage", { label: input.label }));
    }

    /** AC-492: drag a participant header → column reorder (one undo step) + toast. */
    function onSeqReorderParticipant(id: string, targetIndex: number): void {
        const diagramId = currentSeqId();
        if (diagramId === null) {
            return;
        }
        const name = seqParticipantDisplayName(model, findSeqParticipant(activeSeqDiagram, id) ?? { id, name: "" });
        let changed = false;
        store.update((m) => {
            changed = moveSeqParticipantTo(m, diagramId, id, targetIndex);
        });
        if (changed) {
            showToast(tf("seqMovedParticipant", { name }));
        }
    }

    /** AC-493: drag a message line / label → row reorder (one undo step) + toast. */
    function onSeqReorderMessage(id: string, targetIndex: number): void {
        const diagramId = currentSeqId();
        if (diagramId === null) {
            return;
        }
        const message = findSeqMessage(activeSeqDiagram, id);
        const label = seqMessageLabelText(message ?? { id, kind: "sync", fromId: "", toId: "", label: "" });
        let changed = false;
        store.update((m) => {
            changed = moveSeqMessageTo(m, diagramId, id, targetIndex);
        });
        if (changed) {
            showToast(tf("seqMovedMessage", { label }));
        }
    }

    /**
     * 0.15.0 §28.3 (AC-529): lifeline end-cap drag released on the canvas → one store.update
     * (one undo step) + toast. No write / no toast when the value is unchanged.
     */
    function onSeqResizeLifeline(participantId: string, ext: number): void {
        const diagramId = currentSeqId();
        if (diagramId === null) {
            return;
        }
        const participant = findSeqParticipant(activeSeqDiagram, participantId);
        if (!participant) {
            return;
        }
        const current = participant.lifelineExt ?? 0;
        if (ext === current) {
            return;
        }
        const name = seqParticipantDisplayName(model, participant);
        let changed = false;
        store.update((m) => {
            changed = setSeqParticipantLifeline(m, diagramId, participantId, ext);
        });
        if (!changed) {
            return;
        }
        if (ext > 0) {
            showToast(tf("toastSeqLifelineExtended", { name, n: ext }));
        } else {
            showToast(tf("toastSeqLifelineReset", { name }));
        }
    }

    /** AC-491: 「＋ 下一条 →」 — enter chained linking from this message's receiver. */
    function onSeqChainFrom(participantId: string): void {
        seqCanvasRef?.startChain?.(participantId);
    }

    /** AC-491: 「＋ 返回」 — open a reply draft right after this message. */
    function onSeqAppendReply(messageId: string): void {
        seqCanvasRef?.openReplyDraft?.(messageId);
    }

    /** v1.17 §25.2 A3 / AC-458: ＋ 时序图 → new 新时序图, select it, focus the name input. */
    function addSeqDiagram(): void {
        const box: { id: string } = { id: "" };
        store.update((m) => {
            const created = addSequenceDiagram(m, t("seqNewDiagramName"));
            box.id = created.id;
        });
        if (box.id === "") {
            return;
        }
        if (activeDiagram !== "sequence") {
            setActiveDiagram("sequence");
        }
        seqCanvasRef?.endChainForSelection?.();
        activeSeqId = box.id;
        seqSelection = { type: "seqDiagram", id: box.id };
        seqMultiSelection = null;
        showToast(t("seqToastCreatedDiagram"));
        focusSeqFormField("diagram");
    }

    /** v1.17 §25.2 A3 / AC-458: ＋ 参与者 → new 新参与者 in the current diagram, select it, focus the name input. */
    function addSeqParticipantAction(): void {
        const diagramId = currentSeqId();
        if (diagramId === null) {
            showToast(t("seqToastNeedDiagram"));
            return;
        }
        const box: { id: string } = { id: "" };
        store.update((m) => {
            const created = addSeqParticipant(m, diagramId, t("seqNewParticipantName"));
            if (created) {
                box.id = created.id;
            }
        });
        if (box.id === "") {
            return;
        }
        if (activeDiagram !== "sequence") {
            setActiveDiagram("sequence");
        }
        seqCanvasRef?.endChainForSelection?.();
        activeSeqId = diagramId;
        seqSelection = { type: "seqParticipant", id: box.id };
        seqMultiSelection = null;
        showToast(t("seqToastCreatedParticipant"));
        focusSeqFormField("participant");
    }

    /** v1.17 §25.2 A3 / AC-458: ＋ 消息 → default sync first → second (self-call with one participant), select + focus label. */
    function addSeqMessageAction(): void {
        const diagramId = currentSeqId();
        if (diagramId === null) {
            showToast(t("seqToastNeedDiagram"));
            return;
        }
        const diagram = activeSeqDiagram;
        if (!diagram || diagram.participants.length === 0) {
            showToast(t("seqToastNeedParticipant"));
            return;
        }
        const box: { id: string } = { id: "" };
        store.update((m) => {
            const created = addSeqMessage(m, diagramId, { kind: "sync", label: "" });
            if (created) {
                box.id = created.id;
            }
        });
        if (box.id === "") {
            return;
        }
        if (activeDiagram !== "sequence") {
            setActiveDiagram("sequence");
        }
        seqCanvasRef?.endChainForSelection?.();
        activeSeqId = diagramId;
        seqSelection = { type: "seqMessage", id: box.id };
        seqMultiSelection = null;
        showToast(t("seqToastCreatedMessage"));
        focusSeqFormField("message");
    }

    /** v1.17 §25.6 / AC-454–458: adds a note (top by default, or anchored after `anchorMessageId`). */
    function addSeqNoteAction(anchorMessageId: string | null): void {
        const diagramId = currentSeqId();
        if (diagramId === null) {
            showToast(t("seqToastNeedDiagram"));
            return;
        }
        const diagram = activeSeqDiagram;
        if (!diagram || diagram.participants.length === 0) {
            showToast(t("seqToastNeedParticipant"));
            return;
        }
        const box: { id: string } = { id: "" };
        store.update((m) => {
            const created = addSeqNote(m, diagramId, anchorMessageId, t("seqNewNoteText"));
            if (created) {
                box.id = created.id;
            }
        });
        if (box.id === "") {
            return;
        }
        if (activeDiagram !== "sequence") {
            setActiveDiagram("sequence");
        }
        seqCanvasRef?.endChainForSelection?.();
        activeSeqId = diagramId;
        seqSelection = { type: "seqNote", id: box.id };
        seqMultiSelection = null;
        showToast(t("seqToastCreatedNote"));
        focusSeqFormField("note");
    }

    /** v1.17 §25.2 A2 / AC-450: switch the active sequence diagram from the diagram form's select. */
    function switchSeqDiagram(diagramId: string): void {
        if (!findSeqDiagram(model, diagramId)) {
            return;
        }
        seqCanvasRef?.cancelDrag?.();
        activeSeqId = diagramId;
        seqSelection = { type: "seqDiagram", id: diagramId };
        seqMultiSelection = null;
        seqFocusTarget = null;
    }

    function openDeleteSeqDiagramConfirm(diagramId: string): void {
        const diagram = findSeqDiagram(model, diagramId);
        if (!diagram) {
            return;
        }
        const lines = [
            tf("seqDeleteDiagramLine", {
                name: seqDiagramTreeName(diagram),
                participants: diagram.participants.length,
                messages: diagram.messages.length,
                notes: (diagram.notes ?? []).length
            })
        ];
        askConfirm(t("seqDeleteDiagramTitle"), lines, () => {
            store.update((m) => {
                deleteSeqDiagram(m, diagramId);
            });
            const after = store.getState().file.model;
            if (seqSelection && (seqSelection.type === "seqDiagram" ? seqSelection.id === diagramId : validSeqSelection(seqSelection, diagramId) !== null)) {
                seqSelection = null;
            }
            activeSeqId = after.sequence && after.sequence.length > 0 ? after.sequence[0].id : null;
            seqFocusTarget = null;
            showToast(t("seqToastDeletedDiagram"));
        });
    }

    function openDeleteSeqParticipantConfirm(diagramId: string, participantId: string): void {
        const diagram = findSeqDiagram(model, diagramId);
        const p = findSeqParticipant(diagram, participantId);
        if (!diagram || !p) {
            return;
        }
        const impact = seqParticipantImpact(model, diagramId, participantId);
        const lines = [tf("seqDeleteParticipantLine", { name: seqParticipantDisplayName(model, p) })];
        if (impact.msgs > 0) {
            lines.push(tf("seqDeleteParticipantImpact", { msgs: impact.msgs, notes: impact.notes }));
        }
        askConfirm(t("seqDeleteParticipantTitle"), lines, () => {
            store.update((m) => {
                deleteSeqParticipant(m, diagramId, participantId);
            });
            if (seqSelection && seqSelection.type === "seqParticipant" && seqSelection.id === participantId) {
                seqSelection = null;
            }
            showToast(t("seqToastDeletedParticipant"));
        });
    }

    function openDeleteSeqMessageConfirm(diagramId: string, messageId: string): void {
        const diagram = findSeqDiagram(model, diagramId);
        const msg = findSeqMessage(diagram, messageId);
        if (!diagram || !msg) {
            return;
        }
        const lines = [tf("seqDeleteMessageLine", { label: seqMessageLabelText(msg) })];
        askConfirm(t("seqDeleteMessageTitle"), lines, () => {
            store.update((m) => {
                deleteSeqMessage(m, diagramId, messageId);
            });
            if (seqSelection && seqSelection.type === "seqMessage" && seqSelection.id === messageId) {
                seqSelection = null;
            }
            showToast(t("seqToastDeletedMessage"));
        });
    }

    /** v1.17 §25.2 / AC-454: notes delete without a confirmation dialog. */
    function deleteSeqNoteAction(diagramId: string, noteId: string): void {
        const diagram = findSeqDiagram(model, diagramId);
        if (!diagram || !findSeqNote(diagram, noteId)) {
            return;
        }
        store.update((m) => {
            deleteSeqNote(m, diagramId, noteId);
        });
        if (seqSelection && seqSelection.type === "seqNote" && seqSelection.id === noteId) {
            seqSelection = null;
        }
        showToast(t("seqToastDeletedNote"));
    }

    /** v1.17 §25.2 / AC-454: Delete / Backspace in the sequence view — same paths as the right-panel buttons. */
    function requestDeleteSeqSelected(): boolean {
        const sel = seqSelection;
        const diagramId = activeSeqDiagram?.id ?? null;
        if (!sel || diagramId === null) {
            return false;
        }
        const diagram = activeSeqDiagram;
        if (!diagram) {
            return false;
        }
        if (sel.type === "seqDiagram") {
            if (sel.id !== diagram.id && !findSeqDiagram(model, sel.id)) {
                return false;
            }
            openDeleteSeqDiagramConfirm(sel.id);
            return true;
        }
        if (sel.type === "seqParticipant") {
            if (!findSeqParticipant(diagram, sel.id)) {
                return false;
            }
            openDeleteSeqParticipantConfirm(diagram.id, sel.id);
            return true;
        }
        if (sel.type === "seqMessage") {
            if (!findSeqMessage(diagram, sel.id)) {
                return false;
            }
            openDeleteSeqMessageConfirm(diagram.id, sel.id);
            return true;
        }
        if (!findSeqNote(diagram, sel.id)) {
            return false;
        }
        deleteSeqNoteAction(diagram.id, sel.id);
        return true;
    }

    // ---- v1.10 §20.7: use case relation-kind picker (reuses the §18 picker component) ----

    async function openUcKindMenu(relationId: string, clientX: number, clientY: number): Promise<void> {
        if (confirmState || exportState || helpOpen) {
            return;
        }
        const uc = model.useCase;
        const relation = uc?.relations.find((item) => item.id === relationId);
        if (!uc || !relation) {
            return;
        }
        const fromKind = useCaseNodeKind(uc, relation.fromId);
        const toKind = useCaseNodeKind(uc, relation.toId);
        if (!fromKind || !toKind) {
            return;
        }
        closeCreateMenu();
        switcher?.closeMenu?.();
        const options: KindMenuOption[] = useCaseKindsFor(fromKind, toKind).map((kind) => {
            const current = kind === relation.kind;
            return {
                kind,
                current,
                duplicate: !current && findDuplicateUseCaseRelation(uc, kind, relation.fromId, relation.toId, relation.id) !== undefined
            };
        });
        kindMenu = {
            domain: "usecase",
            relationId,
            fromName: ucNodeTreeName(uc, relation.fromId),
            toName: ucNodeTreeName(uc, relation.toId),
            clientX,
            clientY,
            options
        };
        kindMenuSize = { w: 0, h: 0 };
        await tick();
        if (!kindMenu || !kindMenuEl) {
            return;
        }
        const w = kindMenuEl.offsetWidth;
        const h = kindMenuEl.offsetHeight;
        if (w > 0 || h > 0) {
            kindMenuSize = { w, h };
        }
        const target =
            kindMenuEl.querySelector<HTMLButtonElement>('.uml-kind-item[aria-checked="true"]') ??
            kindMenuEl.querySelector<HTMLButtonElement>('.uml-kind-item:not([aria-disabled="true"])');
        target?.focus();
    }

    /** Picks a use case relation kind: only `kind` changes (id / endpoints kept); current closes; rejected keeps open. */
    function chooseUcKind(kind: UseCaseRelationKind): void {
        const menu = kindMenu;
        if (!menu || menu.domain !== "usecase") {
            return;
        }
        const uc = model.useCase;
        const relation = uc?.relations.find((item) => item.id === menu.relationId);
        if (!uc || !relation) {
            closeKindMenu();
            return;
        }
        if (kind === relation.kind) {
            closeKindMenu();
            return;
        }
        const error = useCaseLinkError(uc, kind, relation.fromId, relation.toId, relation.id);
        if (error !== null) {
            showToast(tf("toastEdgeKindFailed", { reason: localizeReason(error, english) }));
            return;
        }
        const relationId = relation.id;
        store.update((m) => {
            setUseCaseRelationKind(m, relationId, kind);
        });
        closeKindMenu();
        showToast(tf("toastUcKindSwitched", { kind: ucRelShort(kind) }), 2600);
    }

    function onDocumentMouseDown(event: MouseEvent): void {
        if (!createMenu && !kindMenu && !quickMenu) {
            return;
        }
        const target = event.target as Element | null;
        const inCreateMenu = target && typeof target.closest === "function" && target.closest(".uml-create-menu") !== null;
        const inKindMenu = target && typeof target.closest === "function" && target.closest(".uml-kind-menu") !== null;
        // A press outside a floating menu closes it; the press itself still reaches the canvas / page.
        if (createMenu && !inCreateMenu) {
            closeCreateMenu();
        }
        if (quickMenu && !inCreateMenu) {
            // 0.10.0 §23.3.3 (B6): click outside the quick-create menu closes it without creating anything.
            closeQuickMenu();
        }
        if (kindMenu && !inKindMenu) {
            closeKindMenu();
        }
    }

    /**
     * v1.8 §15.2: true when `el` is an input control (INPUT / TEXTAREA / SELECT / contentEditable).
     * The Delete / Backspace shortcut checks BOTH `event.target` and `document.activeElement`.
     */
    function isEditableTarget(el: EventTarget | null): boolean {
        const node = el as (HTMLElement & { closest?: (selector: string) => Element | null }) | null;
        if (!node || typeof node.tagName !== "string") {
            return false;
        }
        const tag = node.tagName.toUpperCase();
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
            return true;
        }
        if (node.isContentEditable === true) {
            return true;
        }
        // Engines without isContentEditable (jsdom) fall back to the contenteditable attribute.
        return typeof node.closest === "function" && node.closest('[contenteditable]:not([contenteditable="false"])') !== null;
    }

    /**
     * v1.8 §15.3: keyboard delete uses the SAME entry points as the right-panel delete buttons —
     * classifier / package / relation open the existing confirm dialog (requestDelete*), note is
     * deleted immediately and the selection returns to its target (requestDeleteNote). Returns
     * false when there is no selection or the selected object no longer exists.
     */
    function requestDeleteSelected(): boolean {
        const sel = selection;
        if (!sel) {
            return false;
        }
        if (sel.type === "classifier" && selectedClassifier) {
            requestDeleteClassifier();
            return true;
        }
        if (sel.type === "package" && selectedPackage) {
            requestDeletePackage();
            return true;
        }
        if (sel.type === "relation" && selectedRelation) {
            requestDeleteRelation();
            return true;
        }
        if (sel.type === "note" && selectedNote) {
            requestDeleteNote();
            return true;
        }
        return false;
    }

    function onWindowKeydown(event: KeyboardEvent): void {
        // Do NOT bail on `event.defaultPrevented`: the SiYuan host's own window keydown listener is
        // registered before ours and calls preventDefault() on every trusted Escape (#67). Drag-cancel
        // priority comes from `canvasDragging` below (ClassPreview cancels the drag on its own handler).
        // Inline editors own the keyboard: no global shortcuts / Escape / F2 handling while editing.
        if (renameUi || memberUi || noteUi) {
            return;
        }
        const projectMenuOpen = switcher?.isOpen?.() === true;
        // v1.6 §12.6 / AC-126: Alt+Shift+F toggles canvas fullscreen. Ignored in fields, while a dialog is
        // open and during inline editing (the early return above); extra modifiers never trigger it.
        if (event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && (event.key === "F" || event.key === "f")) {
            const target = event.target as HTMLElement | null;
            const tag = target && target.tagName ? target.tagName.toUpperCase() : "";
            const inField = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable === true;
            if (!inField && !confirmState && !exportState && !helpOpen) {
                event.preventDefault();
                setCanvasFs(!canvasFs);
            }
            return;
        }
        // 0.11.0 §24.2.1 / §24.2.5 (AC-379–AC-396): Ctrl/Cmd+Z undo, Ctrl/Cmd+Shift+Z or Ctrl+Y
        // redo — macOS ⌘ equals Ctrl; guard order mirrors Delete (fields keep native text undo,
        // dialogs / menus / drags never react, empty stack is a silent no-op that does not
        // preventDefault). Requires the last pointerdown / focusin inside this panel (AC-393).
        if ((event.ctrlKey || event.metaKey) && !event.altKey) {
            const key = event.key.toLowerCase();
            const isUndo = !event.shiftKey && key === "z";
            const isRedo = (event.shiftKey && key === "z") || (!event.shiftKey && key === "y");
            if (isUndo || isRedo) {
                if (!panelFocused) {
                    return;
                }
                // 0.13.0 fix (#154, F1 / AC-497 + #155, F3): while a dialog / menu / drag / sequence
                // transient state owns the keyboard, undo-redo is gated AND the event is swallowed —
                // otherwise the browser's native undo runs on the last edited input (e.g.
                // #uml-model-name), rewrites it through `input` and steals focus, which then blocks
                // every later Ctrl+Z. The gate must sit BEFORE the editable-target early return: a
                // canvas pointerdown calls preventDefault() and never moves focus, so the input the
                // user just typed into keeps focus during a drag / chain. The one exception is the
                // sequence draft state (focus in the draft input) — that keeps native text undo
                // (AC-497c). The gate also sits before the repeat / IME early returns so a held key
                // cannot leak either: repeats of a swallowed key stay swallowed until keyup.
                const seqTransient = seqDragging ? (seqCanvasRef?.transientKind?.() ?? "none") : "none";
                const editable = isEditableTarget(event.target) || isEditableTarget(document.activeElement);
                const draftNative = seqTransient === "draft" && editable;
                const gated =
                    !draftNative &&
                    (confirmState ||
                        exportState ||
                        helpOpen ||
                        createMenu ||
                        projectMenuOpen ||
                        kindMenu ||
                        quickMenu ||
                        notePick ||
                        canvasDragging ||
                        ucDragging ||
                        seqDragging);
                if (gated || (gatedUndoHeld && event.repeat)) {
                    event.preventDefault();
                    gatedUndoHeld = true;
                    if (seqTransient === "chain") {
                        // 0.13.0 §26.3 / AC-489 / AC-497: undo-redo is gated during drag / draft / chain;
                        // pressing undo while chained ends the chain (the undo itself runs on the next press).
                        if (!event.repeat) {
                            seqCanvasRef?.endChain?.();
                        }
                    }
                    return;
                }
                // Outside the gate the 0.11.0 contract stands: fields keep native text undo (AC-393),
                // repeat / IME are ignored without preventDefault (AC-380), and an empty stack is a
                // silent no-op (AC-381).
                if (editable) {
                    return;
                }
                if (event.repeat || event.isComposing || event.keyCode === 229) {
                    return;
                }
                const handled = isUndo ? runUndo() : runRedo();
                if (handled) {
                    event.preventDefault();
                }
                return;
            }
        }
        if (event.key === "F2") {
            const target = event.target as HTMLElement | null;
            const tag = target && target.tagName ? target.tagName.toUpperCase() : "";
            const inField = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable === true;
            // 0.10.0 §23.2.8 (AC-356): F2 is ignored while a multi-selection (≥ 2) is active.
            if (multiActiveCount >= 2) {
                return;
            }
            if (activeDiagram === "usecase") {
                if (!inField && !confirmState && !exportState && !helpOpen && !createMenu && !projectMenuOpen && !kindMenu && !ucDragging && ucSelection) {
                    event.preventDefault();
                    void ucCanvasRef?.startRenameSelected?.();
                }
                return;
            }
            if (activeDiagram === "sequence") {
                // v1.17 §25.2 (0.12.0): F2 jumps to the selected sequence object's name / label field in the right form.
                const ssel = seqSelection;
                if (!inField && !confirmState && !exportState && !helpOpen && !projectMenuOpen && !seqDragging && ssel) {
                    const exists = ssel.type === "seqDiagram" ? findSeqDiagram(model, ssel.id) !== undefined : validSeqSelection(ssel, activeSeqDiagram?.id ?? null) !== null;
                    if (exists) {
                        event.preventDefault();
                        void tick().then(() => {
                            if (ssel.type === "seqDiagram") {
                                seqFormRef?.focusName?.();
                            } else if (ssel.type === "seqParticipant") {
                                seqFormRef?.focusParticipantName?.();
                            } else if (ssel.type === "seqMessage") {
                                seqFormRef?.focusLabel?.();
                            } else {
                                seqFormRef?.focusNoteText?.();
                            }
                        });
                    }
                }
                return;
            }
            const sel = selection;
            if (!inField && !confirmState && !exportState && !helpOpen && !createMenu && !projectMenuOpen && !canvasDragging && sel) {
                if (sel.type === "classifier" && model.classifiers.some((item) => item.id === sel.id)) {
                    event.preventDefault();
                    void openInlineRename("node", sel.id);
                } else if (sel.type === "package" && model.packages.some((item) => item.id === sel.id)) {
                    event.preventDefault();
                    void openInlineRename("pkg", sel.id);
                } else if (sel.type === "note" && (model.notes ?? []).some((item) => item.id === sel.id)) {
                    event.preventDefault();
                    void openInlineNote(sel.id);
                }
            }
            return;
        }
        // v1.8 §15.1–15.3 (0.5.0): Delete / Backspace deletes the selected object through the same
        // path as the right-panel delete buttons. Only unmodified presses (Shift / Ctrl / ⌘ / Alt
        // never trigger or preventDefault), ignoring key repeat and IME composition; ignored while
        // inline editing (early return above), in input controls, with a dialog / menu open or
        // during a drag. preventDefault only when the key was actually handled.
        if (event.key === "Delete" || event.key === "Backspace") {
            if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
                return;
            }
            if (event.repeat) {
                return;
            }
            if (event.isComposing || event.keyCode === 229) {
                return;
            }
            if (isEditableTarget(event.target) || isEditableTarget(document.activeElement)) {
                return;
            }
            if (confirmState || exportState || helpOpen || createMenu || projectMenuOpen || canvasDragging || notePick || seqDragging) {
                return;
            }
            if (activeDiagram === "usecase") {
                if (kindMenu || ucDragging) {
                    return;
                }
                // 0.10.0 §23.4.1 (AC-367): multi-selection (≥ 2) → one confirmation dialog + batch delete.
                if (activeUcMulti && activeUcMulti.length >= 2) {
                    event.preventDefault();
                    requestDeleteUcMulti(activeUcMulti);
                    return;
                }
                if (requestDeleteUcSelected()) {
                    event.preventDefault();
                }
                return;
            }
            if (activeDiagram === "sequence") {
                // 0.15.0 §28.5–§28.6 (AC-540): with a marquee multi-selection (≥ 2, primary included)
                // Delete removes nothing — the selection is for highlighting / Esc only.
                if (activeSeqMulti && activeSeqMulti.length >= 2) {
                    event.preventDefault();
                    return;
                }
                // v1.17 §25.2 / AC-454 (0.12.0): same entry points as the right-panel delete buttons.
                if (requestDeleteSeqSelected()) {
                    event.preventDefault();
                }
                return;
            }
            if (activeClassMulti && activeClassMulti.length >= 2) {
                event.preventDefault();
                requestDeleteClassMulti(activeClassMulti);
                return;
            }
            if (requestDeleteSelected()) {
                event.preventDefault();
            }
            return;
        }
        if (event.key === "Escape") {
            // v1.6 §12.2 / v1.10 §20.5: Esc order — cancel drag → note-pick state → dialogs → create menu →
            // project menu → exit system fullscreen → exit canvas fullscreen. The use case canvas drag
            // cancels here; the class preview cancels its own drag in its window handler.
            if (seqDragging) {
                // 0.13.0 §26.3 / AC-497: sequence transient states resolve first (draft → drag / chain).
                event.preventDefault();
                seqCanvasRef?.cancelEsc?.();
                return;
            }
            if (ucDragging) {
                event.preventDefault();
                ucCanvasRef?.cancelDrag?.();
                return;
            }
            if (canvasDragging) {
                return;
            }
            if (multiActiveCount >= 2) {
                // 0.10.0 §23.2.8 (AC-355): Esc clears the whole multi selection (= click blank) right after
                // drag cancel and before the note-pick state.
                event.preventDefault();
                clearMultiSelection();
                return;
            }
            if (activeDiagram === "sequence" && seqSelection) {
                // v1.17 §25.2 A5 (0.12.0): Esc clears the sequence selection (= click blank).
                event.preventDefault();
                seqSelection = null;
                return;
            }
            if (notePick) {
                // v0.9.0 §22.3.4 (B3): cancels the transient click-to-attach state first; in canvas
                // fullscreen this Esc only cancels the pick state and never exits fullscreen.
                event.preventDefault();
                exitNotePick();
                return;
            }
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
                return;
            }
            if (kindMenu) {
                event.preventDefault();
                closeKindMenu();
                return;
            }
            if (createMenu) {
                event.preventDefault();
                closeCreateMenu();
                return;
            }
            if (projectMenuOpen) {
                event.preventDefault();
                switcher?.closeMenu?.();
                return;
            }
            if (canvasFs) {
                event.preventDefault();
                if (systemFs || fullscreenElement() !== null) {
                    exitSystemFs();
                    return;
                }
                setCanvasFs(false);
            }
            return;
        }
        // Ctrl/⌘ + = / - / 0 zoom shortcuts; ignored while any dialog / the create menu is open (spec v1.2 §2.8).
        if (!(event.ctrlKey || event.metaKey)) {
            return;
        }
        if (confirmState || exportState || helpOpen || createMenu || projectMenuOpen || activeEmpty) {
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
        if (activeEmpty) {
            return;
        }
        const next = stepZoom(zoom, direction);
        if (Math.abs(next - zoom) < 1e-6) {
            return;
        }
        await applyZoom(next, anchor ?? viewportCenter());
    }

    function zoomWheelStep(direction: 1 | -1, anchor: { x: number; y: number }): void {
        if (activeEmpty) {
            return;
        }
        const next = wheelZoom(zoom, direction);
        if (Math.abs(next - zoom) < 1e-6) {
            return;
        }
        void applyZoom(next, anchor);
    }

    async function zoomReset100(): Promise<void> {
        if (activeEmpty || Math.abs(zoom - 1) < 0.001) {
            return;
        }
        await applyZoom(1, viewportCenter());
    }

    async function zoomFit(): Promise<void> {
        if (activeEmpty || !scrollEl) {
            return;
        }
        const size = activeDiagram === "sequence" ? seqCanvasSize : activeDiagram === "usecase" ? ucLayoutSize : layoutSize;
        const fit = fitZoom(size.w, size.h, scrollEl.clientWidth, scrollEl.clientHeight);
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
        if (activeEmpty) {
            return;
        }
        const nowMs = Date.now();
        if (nowMs - lastWheelAt < 40) {
            return;
        }
        lastWheelAt = nowMs;
        zoomWheelStep(event.deltaY < 0 ? 1 : -1, { x: event.clientX, y: event.clientY });
    }

    // ---- v1.6 §12 (0.4.0 F1): canvas fullscreen (pure view state, never persisted) ----

    function fullscreenElement(): Element | null {
        const doc = document as Document & { webkitFullscreenElement?: Element | null };
        return doc.fullscreenElement || doc.webkitFullscreenElement || null;
    }

    function syncSystemFs(): void {
        systemFs = fullscreenElement() !== null;
    }

    function exitSystemFs(): void {
        const doc = document as Document & { webkitExitFullscreen?: () => Promise<void> | void };
        const exit = doc.exitFullscreen || doc.webkitExitFullscreen;
        if (typeof exit !== "function") {
            systemFs = false;
            return;
        }
        try {
            const pending = exit.call(doc) as Promise<void> | void | undefined;
            if (pending && typeof pending.then === "function") {
                pending.then(syncSystemFs, syncSystemFs);
            } else {
                syncSystemFs();
            }
        } catch {
            syncSystemFs();
        }
    }

    /** ⛶ 系统全屏：Fullscreen API on the panel root; failures keep the canvas fullscreen and toast (AC-127). */
    function toggleSystemFs(): void {
        if (systemFs || fullscreenElement() !== null) {
            exitSystemFs();
            return;
        }
        const root = panelEl as (HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void }) | undefined;
        if (!root) {
            return;
        }
        const request = root.requestFullscreen || root.webkitRequestFullscreen;
        if (typeof request !== "function") {
            showToast(t("toastSysFsUnsupported"), 3200);
            return;
        }
        const rejected = (): void => {
            showToast(t("toastSysFsRejected"), 3200);
        };
        try {
            const pending = request.call(root) as Promise<void> | void | undefined;
            if (pending && typeof pending.then === "function") {
                pending.then(syncSystemFs, rejected);
            } else {
                syncSystemFs();
            }
        } catch {
            rejected();
        }
    }

    /** Writes the pre-toggle scroll offsets back after the layout switched (and again on the next frame). */
    async function restoreCanvasScroll(left: number, top: number): Promise<void> {
        const apply = (): void => {
            if (scrollEl) {
                scrollEl.scrollLeft = left;
                scrollEl.scrollTop = top;
            }
        };
        apply();
        await tick();
        apply();
        if (typeof requestAnimationFrame === "function") {
            if (scrollRestoreRaf !== null) {
                cancelAnimationFrame(scrollRestoreRaf);
            }
            scrollRestoreRaf = requestAnimationFrame(() => {
                scrollRestoreRaf = null;
                apply();
            });
        }
    }

    interface CanvasFsOptions {
        /** Suppress the enter/exit toast (project switches show their own toast). */
        silent?: boolean;
        /** Skip restoring the scroll offsets (the caller resets the view state itself). */
        keepScroll?: boolean;
    }

    function setCanvasFs(on: boolean, opts: CanvasFsOptions = {}): void {
        if (canvasFs === on) {
            return;
        }
        if (on) {
            closeCreateMenu();
            closeKindMenu();
            switcher?.closeMenu?.();
        }
        const left = scrollEl ? scrollEl.scrollLeft : 0;
        const top = scrollEl ? scrollEl.scrollTop : 0;
        canvasFs = on;
        if (opts.keepScroll !== false) {
            void restoreCanvasScroll(left, top);
        }
        if (!on && (systemFs || fullscreenElement() !== null)) {
            exitSystemFs();
        }
        if (!opts.silent) {
            showToast(on ? t("toastCanvasFsOn") : t("toastCanvasFsOff"), 2000);
        }
    }

    // ---- v1.8 §16 (0.5.0 F5): non-fullscreen left / right pane hide (pure view state, never persisted) ----

    /**
     * Shows / hides one side pane (§16.2). Only the panel display changes: zoom, selection, the model,
     * open dialogs and menus are untouched; the canvas scroll offsets are written back because hiding a
     * pane widens / narrows the canvas (again on the next frame, like the fullscreen toggle). Fullscreen
     * never calls this — it only hides the toggle buttons and restores the pane state on exit (§16.4).
     */
    function togglePane(side: "left" | "right"): void {
        const left = scrollEl ? scrollEl.scrollLeft : 0;
        const top = scrollEl ? scrollEl.scrollTop : 0;
        if (side === "left") {
            leftHidden = !leftHidden;
        } else {
            rightHidden = !rightHidden;
        }
        void restoreCanvasScroll(left, top);
        if (side === "left") {
            showToast(t(leftHidden ? "toastPaneLeftHidden" : "toastPaneLeftShown"), 2000);
        } else {
            showToast(t(rightHidden ? "toastPaneRightHidden" : "toastPaneRightShown"), 2000);
        }
    }

    function setSelection(next: Selection | null): void {
        selection = next;
        multiSelection = null;
    }

    function onModelName(value: string): void {
        store.update(
            (m) => {
                m.name = value;
            },
            { coalesce: "model:name" }
        );
    }

    // ---- Project switcher (v0.2.0 §10.4, AC-63–66) ----

    function projectDisplayName(name: string): string {
        return name.trim() === "" ? t("modelNamePlaceholder") : name;
    }

    /** Pure view state never crosses projects: clear selection, reset zoom to 100%, scroll top-left, close menus. */
    function resetProjectViewState(): void {
        // v1.6 §12.9 / AC-128: switching / creating / copying / deleting a project leaves canvas fullscreen.
        if (canvasFs) {
            setCanvasFs(false, { silent: true, keepScroll: false });
        }
        // v1.8 §16.3 / AC-168: pane hide is pure view state — a project change shows both panes again.
        leftHidden = false;
        rightHidden = false;
        selection = null;
        ucSelection = null;
        multiSelection = null;
        ucMultiSelection = null;
        seqMultiSelection = null;
        // v1.17 §25.8 / AC-430 (0.12.0): a project change clears the sequence selection + active diagram.
        seqSelection = null;
        activeSeqId = null;
        seqFocusTarget = null;
        closeQuickMenu();
        activeDiagram = "class";
        canvasDragging = false;
        ucDragging = false;
        seqDragging = false;
        zoom = 1;
        // v1.9 §19.4: tree collapse is pure view state — switching / creating / copying / deleting a
        // project shows every package expanded again.
        collapsedTree = [];
        closeCreateMenu();
        closeKindMenu();
        exitNotePick();
        if (scrollEl) {
            scrollEl.scrollLeft = 0;
            scrollEl.scrollTop = 0;
        }
    }

    function reportProjectOpError(result: { ok: boolean; error?: string }): void {
        if (result.ok) {
            return;
        }
        // A failed flush is already shown by the top-bar save status (save failed + retry).
        if (result.error && store.getState().error === "") {
            showToast(tf("saveFailed", { message: result.error }), 3200);
        }
    }

    async function onProjectSwitch(id: string): Promise<void> {
        if (store.getState().switching) {
            return;
        }
        exitNotePick();
        discardInlineEdits();
        const result = await store.switchProject(id);
        if (!result.ok) {
            reportProjectOpError(result);
            return;
        }
        resetProjectViewState();
        // v1.8 §17.9: opening a project with overlapping overrides legalises it on load and toasts.
        if (!showLoadAvoidToast(store.consumeAvoidMoved(), store.getState().file.model)) {
            const switched = store.getState().projects.find((project) => project.id === id);
            showToast(tf("projSwitchToast", { name: projectDisplayName(switched?.name ?? "") }), 2200);
        }
    }

    async function onProjectCreate(): Promise<void> {
        if (store.getState().switching) {
            return;
        }
        exitNotePick();
        discardInlineEdits();
        const result = await store.createProject();
        if (!result.ok) {
            reportProjectOpError(result);
            return;
        }
        resetProjectViewState();
        const created = store.getState().projects.find((project) => project.id === result.id);
        showToast(tf("projNewToast", { name: projectDisplayName(created?.name ?? "") }));
        await tick();
        switcher?.focusName?.();
    }

    async function onProjectCopy(id: string): Promise<void> {
        if (store.getState().switching) {
            return;
        }
        exitNotePick();
        discardInlineEdits();
        const result = await store.copyProject(id);
        if (!result.ok) {
            reportProjectOpError(result);
            return;
        }
        resetProjectViewState();
        const created = store.getState().projects.find((project) => project.id === result.id);
        // v1.8 §17.9: a copied project's initial model may have been legalised (legacy source overlaps).
        if (!showLoadAvoidToast(store.consumeAvoidMoved(), store.getState().file.model)) {
            showToast(tf("projCopyToast", { name: projectDisplayName(created?.name ?? "") }));
        }
        await tick();
        switcher?.focusName?.();
    }

    async function onProjectRename(id: string, name: string): Promise<void> {
        if (store.getState().switching) {
            return;
        }
        const result = await store.renameProject(id, name);
        reportProjectOpError(result);
    }

    function onProjectDeleteRequest(id: string): void {
        const state = store.getState();
        if (state.switching || state.projects.length <= 1) {
            return;
        }
        const target = state.projects.find((project) => project.id === id);
        if (!target) {
            return;
        }
        const name = projectDisplayName(target.name);
        askConfirm(
            t("projDeleteTitle"),
            [tf("projDeleteConfirmLine", { name })],
            () => {
                void doDeleteProject(id, name);
            },
            t("projDeleteTitle")
        );
    }

    async function doDeleteProject(id: string, name: string): Promise<void> {
        exitNotePick();
        discardInlineEdits();
        const wasActive = store.getState().activeProjectId === id;
        const result = await store.deleteProject(id);
        if (!result.ok) {
            reportProjectOpError(result);
            return;
        }
        if (wasActive) {
            resetProjectViewState();
        }
        // v1.8 §17.9: deleting the active project opens its neighbour — overlaps are legalised on load.
        const opened = wasActive ? store.consumeAvoidMoved() : [];
        if (!showLoadAvoidToast(opened, store.getState().file.model)) {
            showToast(tf("projDeleteToast", { name }), 2400);
        }
    }

    async function focusFormName(kind: "package" | "classifier" | "uc"): Promise<void> {
        await tick();
        if (kind === "package") {
            packageForm?.focusName?.();
        } else if (kind === "classifier") {
            classifierForm?.focusName?.();
        } else {
            ucFormRef?.focusName?.();
        }
    }

    function addTopPackage(): void {
        const box: { id: string } = { id: "" };
        // v1.8 §17.4 #6 / §17.8: the new package enters the automatic flow (no override); if the flow
        // change collides with a manual unit, the manual unit yields (active = the new package).
        afterEdit(
            (m) => {
                const created = addPackage(m, null, t("newPackageName"));
                if (created) {
                    box.id = created.id;
                }
            },
            () => (box.id === "" ? null : [`pkg:${box.id}`])
        );
        if (box.id === "") {
            return;
        }
        selection = { type: "package", id: box.id };
        void focusFormName("package");
    }

    function createClassifierIn(packageId: string | null, kind: "class" | "interface"): void {
        const box: { id: string } = { id: "" };
        afterEdit(
            (m) => {
                const created = addClassifier(m, kind, packageId, kind === "interface" ? t("newInterfaceName") : t("newClassName"));
                if (created) {
                    box.id = created.id;
                }
            },
            () => (box.id === "" ? null : [`node:${box.id}`])
        );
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
            afterEdit(
                (m) => {
                    const created = addPackage(m, parentId, t("newSubpackageName"));
                    if (created) {
                        box.id = created.id;
                    }
                },
                () => (box.id === "" ? null : [`pkg:${box.id}`])
            );
            if (box.id !== "") {
                selection = { type: "package", id: box.id };
                void focusFormName("package");
            }
            return;
        }
        createClassifierIn(selectedPackage.id, kind);
    }

    function doLoadSample(): void {
        discardInlineEdits();
        closeKindMenu();
        closeCreateMenu();
        exitNotePick();
        ucCanvasRef?.cancelDrag?.();
        seqCanvasRef?.cancelDrag?.();
        collapsedTree = [];
        const wasEmpty = isProjectEmpty(store.getState().file.model);
        if (wasEmpty) {
            // 0.13.0 §26.2 / AC-466: empty project → whole project = sample (name kept, no layout override).
            store.replaceModel(createFullSampleModel());
            selection = null;
            ucSelection = null;
            multiSelection = null;
            ucMultiSelection = null;
            seqSelection = null;
            seqMultiSelection = null;
            seqFocusTarget = null;
            const loadedSeq = store.getState().file.model.sequence;
            activeSeqId = loadedSeq && loadedSeq.length > 0 ? loadedSeq[0].id : null;
            closeQuickMenu();
            zoom = 1;
            showToast(t("toastSampleLoaded"));
            return;
        }
        // 0.13.0 §26.2 / AC-467–480: non-empty project → incremental merge (one store.update = one undo step).
        // Keep the current view / tab and zoom; clear selections; toast with the increment counts.
        let summary: SampleMergeSummary | null = null;
        store.update((m) => {
            const res = mergeSampleModel(m);
            for (const key of Object.keys(m) as (keyof Model)[]) {
                delete (m as unknown as Record<string, unknown>)[key];
            }
            Object.assign(m, res.model);
            summary = res.summary;
        });
        selection = null;
        ucSelection = null;
        multiSelection = null;
        ucMultiSelection = null;
        seqSelection = null;
        seqMultiSelection = null;
        seqFocusTarget = null;
        if (activeSeqId !== null && !findSeqDiagram(store.getState().file.model, activeSeqId)) {
            activeSeqId = fallbackActiveSeqId();
        }
        // AC-478: keep the current tab and zoom; clear the selection (all views).
        closeQuickMenu();
        const s = summary as SampleMergeSummary | null;
        if (s) {
            showToast(mergeToastText(s), 3600);
        }
    }

    /**
     * 0.13.0 §26.6.2 / fix (#154, F2): toastSampleMerged with the five distinct placeholders; zero-count
     * clauses are omitted by assembling the template's own clauses (zh「、」「；」, en ", " ";") — no
     * cross-language punctuation regexes (an en comma was being eaten and a zero count swallowed the
     * following clauses).
     */
    function mergeToastText(s: SampleMergeSummary): string {
        return formatMergeToast(t("toastSampleMerged"), {
            pkg: s.packages,
            cls: s.classifiers,
            rel: s.relations,
            uc: s.ucElements,
            seq: s.seqDiagrams
        });
    }

    function requestLoadSample(): void {
        if (isEmptyAll) {
            doLoadSample();
            return;
        }
        askConfirm(t("sampleConfirmTitle"), [t("sampleConfirmLine")], doLoadSample, t("sampleMergeOk"));
    }

    function doClearModel(): void {
        discardInlineEdits();
        closeKindMenu();
        closeCreateMenu();
        exitNotePick();
        ucCanvasRef?.cancelDrag?.();
        seqCanvasRef?.cancelDrag?.();
        collapsedTree = [];
        store.replaceModel(createEmptyModel());
        selection = null;
        ucSelection = null;
        multiSelection = null;
        ucMultiSelection = null;
        // v1.17 §25.8 / AC-455 (0.12.0): 清空模型 clears the sequence diagrams + view state too.
        seqSelection = null;
        seqMultiSelection = null;
        activeSeqId = null;
        seqFocusTarget = null;
        closeQuickMenu();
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
        const noteCount = noteDeleteImpact(model, "package", pkg.id);
        if (noteCount > 0) {
            lines.push(tf("deleteNotesImpact", { n: noteCount }));
        }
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
        if (impact.notes > 0) {
            lines.push(tf("deleteNotesImpact", { n: impact.notes }));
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
        const noteCount = noteDeleteImpact(model, "relation", relation.id);
        if (noteCount > 0) {
            lines.push(tf("deleteNotesImpact", { n: noteCount }));
        }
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
        // v1.8 §17.4 #6: the copy enters the automatic flow (no override); a manual unit displaced by
        // the flow change yields. No avoidance → the original「已复制」toast stays byte-identical.
        const outcome = afterEdit(
            (m) => {
                const copy = duplicateClassifier(m, classifier.id, undefined, options);
                if (copy) {
                    box.id = copy.id;
                }
            },
            () => (box.id === "" ? null : [`node:${box.id}`]),
            { toast: false }
        );
        if (box.id === "") {
            return;
        }
        selection = { type: "classifier", id: box.id };
        void focusFormName("classifier");
        showToast(appendAvoidSuffix(t("toastDuplicated"), outcome.suffix));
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

    /**
     * v1.8 §17.4 / §17.6: applies the overrides yielded by overlap avoidance inside the SAME store
     * update as the active object's own override (one rev increment, atomic commit).
     */
    function applyAvoidOverrides(m: Model, avoid?: AvoidCommit): void {
        if (!avoid) {
            return;
        }
        for (const [id, override] of Object.entries(avoid.classifiers)) {
            setClassifierLayoutOverride(m, id, override);
        }
        for (const [id, patch] of Object.entries(avoid.packages)) {
            setPackageLayoutOverride(m, id, patch);
        }
    }

    /**
     * v1.8 §17.4 #5–9 / §17.8 / §17.10: commit-layer legalisation wrapper (Demo `afterModelEdit`).
     * Runs `mutate` on the draft, then the default-mode solver with `active` = the edited / created
     * shape(s) — strictly inside ONE store update (one rev increment, one autosave). Only overrides
     * of shapes the solver actually moved are written back; when nothing conflicts the model is
     * untouched and no avoidance toast appears. Moved shapes → standalone `avoidToast` (or the
     * returned `suffix` merged into the caller's own toast, §17.10 quick add / paste).
     */
    function afterEdit(mutate: (m: Model) => void, active: EditActive = null, opts: { toast?: boolean; coalesce?: string } = {}): EditOutcome {
        const outcome: EditOutcome = { moved: [], toast: "", suffix: "" };
        store.update(
            (m) => {
            mutate(m);
            const resolved = typeof active === "function" ? active(m) : active;
            const result = legalizeModel(m, english ? "en" : "zh", resolved);
            if (result.count === 0) {
                return;
            }
            applyAvoidOverrides(m, result);
            outcome.moved = result.moved;
            outcome.toast = avoidToastText(m, result.moved);
            outcome.suffix = avoidSuffixText(m, result.moved);
        },
            opts.coalesce !== undefined ? { coalesce: opts.coalesce } : undefined
        );
        if (opts.toast !== false && outcome.toast !== "") {
            showToast(outcome.toast);
        }
        return outcome;
    }

    /** §17.9: shows the load-avoidance toast for `moved` names resolved against `source`; false when nothing to show. */
    function showLoadAvoidToast(moved: readonly string[], source: Model): boolean {
        if (moved.length === 0) {
            return false;
        }
        const text = avoidToastText(source, moved);
        if (text === "") {
            return false;
        }
        showToast(text, 3400);
        return true;
    }

    /**
     * Package move/resize release: persist the geometry override (move passes {x,y}; resize passes all four),
     * the v1.11 §2.5 pins that keep every other automatic shape at its drag-start position (task #102) and
     * the yielded avoidance overrides — all in ONE store update. Pins go first so a shape that was pressed
     * and moved by avoidance (push resize) ends up with the solver's override.
     */
    function onCommitPackageLayout(id: string, patch: PackageLayoutOverride, avoid?: AvoidCommit, pins?: PackageDragPins, notePins?: Record<string, NoteLayoutOverride>): void {
        store.update((m) => {
            if (pins) {
                for (const [pid, ov] of Object.entries(pins.packages)) {
                    setPackageLayoutOverride(m, pid, ov);
                }
                for (const [cid, ov] of Object.entries(pins.classifiers)) {
                    setClassifierLayoutOverride(m, cid, ov);
                }
            }
            // 0.11.0 §24.3 (AC-398): automatic notes ride along pinned at their drag-start spot.
            if (notePins) {
                for (const [nid, ov] of Object.entries(notePins)) {
                    setNoteLayoutOverride(m, nid, ov);
                }
            }
            setPackageLayoutOverride(m, id, patch);
            applyAvoidOverrides(m, avoid);
        });
    }

    /** Class / interface resize release (v0.2.0 §10.10): persist {x, y, w, h}; v1.8 §17.6: plus yielded overrides; moving later preserves w / h. */
    function onCommitClassifierLayout(id: string, patch: ClassifierLayoutOverride, avoid?: AvoidCommit): void {
        store.update((m) => {
            setClassifierLayoutOverride(m, id, patch);
            applyAvoidOverrides(m, avoid);
        });
    }

    // ---- Notes (v1.5 §11.4) ----

    function targetSelection(targetKind: NoteTargetKind, targetId: string): Selection {
        if (targetKind === "classifier") {
            return { type: "classifier", id: targetId };
        }
        if (targetKind === "package") {
            return { type: "package", id: targetId };
        }
        return { type: "relation", id: targetId };
    }

    /**
     * v1.5 §11.4: "＋ 添加备注" creates a default note ("新备注" / "New note") on the target, selects
     * it, and the freshly mounted NoteForm focuses + selects its text for immediate overwrite.
     */
    function addNoteToTarget(targetKind: NoteTargetKind, targetId: string): void {
        const box: { id: string } = { id: "" };
        const defaultText = t("noteDefaultText");
        store.update((m) => {
            const created = addNote(m, targetKind, targetId, defaultText);
            if (created) {
                box.id = created.id;
            }
        });
        if (box.id === "") {
            return;
        }
        selection = { type: "note", id: box.id };
        noteFocusId = box.id;
        void tick().then(() => {
            if (noteFocusId === box.id) {
                noteFocusId = null;
            }
        });
    }

    function onSelectNote(noteId: string): void {
        noteFocusId = null;
        selection = { type: "note", id: noteId };
    }

    function onSelectNoteTarget(targetKind: NoteTargetKind, targetId: string): void {
        noteFocusId = null;
        selection = targetSelection(targetKind, targetId);
    }

    /** NoteForm「删除备注」: delete the note (no confirm), return the selection to its target + toast. */
    function requestDeleteNote(): void {
        const note: Note | null = selectedNote;
        if (!note) {
            return;
        }
        const target = targetSelection(note.targetKind, note.targetId);
        discardInlineEdits();
        store.update((m) => {
            deleteNote(m, note.id);
        });
        selection = target;
        showToast(t("toastNoteDeleted"));
    }

    // ---- 0.10.0 §23: Shift multi-select, group move, batch delete, quick create ----

    /** Canvas Shift+click toggle result (class) → write the primary selection + multi set together. */
    function onClassMultiChange(next: { selection: ClassMultiItem | null; multi: ClassMultiItem[] | null }): void {
        selection = next.selection;
        multiSelection = next.multi;
    }

    /** Canvas Shift+click toggle result (use case) → write the primary selection + multi set together. */
    function onUcMultiChange(next: { selection: UcMultiItem | null; multi: UcMultiItem[] | null }): void {
        ucSelection = next.selection;
        ucMultiSelection = next.multi;
    }

    /** 0.15.0 §28.6 (AC-539 / AC-544): use case marquee release → write the primary selection + multi set. */
    function onUcMarqueeChange(next: { selection: UcMultiItem | null; multi: UcMultiItem[] | null }): void {
        ucSelection = next.selection;
        ucMultiSelection = next.multi;
    }

    /** A plain press on an unselected class-canvas element collapses the multi set (then single-drags, AC-344). */
    function onClassMultiClear(): void {
        multiSelection = null;
    }

    /** 0.15.0 §28.6 (AC-538–544): class marquee release → write the primary selection + multi set together. */
    function onClassMarqueeChange(next: { selection: ClassMultiItem | null; multi: ClassMultiItem[] | null }): void {
        selection = next.selection;
        multiSelection = next.multi;
    }

    /** 0.15.0 §28.6 (AC-541): a < 5px blank release on the class canvas clears the selection + multi set. */
    function onClassMarqueeClear(): void {
        selection = null;
        multiSelection = null;
    }

    /** Esc with an active multi set (≥ 2): clear the whole group selection (= click blank), §23.2.8 / AC-355. */
    function clearMultiSelection(): void {
        if (activeDiagram === "usecase") {
            ucMultiSelection = null;
            ucSelection = null;
        } else if (activeDiagram === "sequence") {
            seqMultiSelection = null;
            seqSelection = null;
        } else {
            multiSelection = null;
            selection = null;
        }
    }

    /** 0.15.0 §28.6 (AC-540): sequence marquee release → primary selection + multi set together. */
    function onSeqMarqueeChange(next: { selection: SeqMultiItem | null; multi: SeqMultiItem[] | null }): void {
        seqSelection = next.selection ? { type: next.selection.type, id: next.selection.id } : null;
        seqMultiSelection = next.multi;
        seqFocusTarget = null;
    }

    /** 0.10.0 §23.2.3–§23.2.5: class group drag release — one store.update + toastGroupMoved / toastGroupMoveFailed. */
    function onClassGroupMoveCommit(items: ClassMultiItem[], delta: { dx: number; dy: number }): void {
        const lang = english ? "en" : "zh";
        const outcome = { ok: false, avoided: false, movedKeys: [] as string[] };
        store.update((m) => {
            const start = classGroupStartFromModel(m, lang);
            const result = commitClassGroupMove(m, start, items, delta, lang);
            outcome.ok = result.ok;
            outcome.avoided = result.avoided;
            outcome.movedKeys = result.movedKeys;
        });
        if (!outcome.ok) {
            showToast(t("toastGroupMoveFailed"), 2800);
            return;
        }
        const base = tf("toastGroupMoved", { n: items.length });
        const suffix = outcome.avoided ? avoidSuffixText(model, outcome.movedKeys) : "";
        showToast(appendAvoidSuffix(base, suffix), 3400);
    }

    /** 0.10.0 §23.2.4–§23.2.5: use case group drag release — one store.update + toast. */
    function onUcGroupMoveCommit(items: UcMultiItem[], delta: { dx: number; dy: number }): void {
        const outcome = { ok: false, avoided: false, movedKeys: [] as string[] };
        store.update((m) => {
            const start = ucGroupStartFromModel(m);
            if (!start) {
                return;
            }
            const result = commitUcGroupMove(m, start, items, delta);
            outcome.ok = result.ok;
            outcome.avoided = result.avoided;
            outcome.movedKeys = result.movedKeys;
        });
        if (!outcome.ok) {
            showToast(t("toastGroupMoveFailed"), 2800);
            return;
        }
        const base = tf("toastGroupMoved", { n: items.length });
        const suffix = outcome.avoided ? avoidSuffixText(model, outcome.movedKeys) : "";
        showToast(appendAvoidSuffix(base, suffix), 3400);
    }

    /** 0.10.0 §23.4.1 (AC-367–371): multi-selection Delete → one confirmation dialog → batch delete (class). */
    function requestDeleteClassMulti(items: ClassMultiItem[]): void {
        const list = items.slice();
        const plan = planClassMultiDelete(model, list);
        const text = formatClassMultiDelete(plan);
        askConfirm(
            text.title,
            text.lines,
            () => {
                multiSelection = null;
                selection = null;
                store.update((m) => {
                    performClassMultiDelete(m, list);
                });
                showToast(tf("toastMultiDeleted", { n: list.length }), 3000);
            },
            t("confirmDelete")
        );
    }

    /** 0.10.0 §23.4.1 (AC-367–371): multi-selection Delete → one confirmation dialog → batch delete (use case). */
    function requestDeleteUcMulti(items: UcMultiItem[]): void {
        const list = items.slice();
        const plan = planUcMultiDelete(model, list);
        const text = formatUcMultiDelete(plan);
        askConfirm(
            text.title,
            text.lines,
            () => {
                ucMultiSelection = null;
                ucSelection = null;
                store.update((m) => {
                    performUcMultiDelete(m, list);
                });
                showToast(tf("toastMultiDeleted", { n: list.length }), 3000);
            },
            t("confirmDelete")
        );
    }

    // ---- 0.10.0 §23.3.1–§23.3.2: quick-create menu（「＋」 link released on blank canvas） ----

    function closeQuickMenu(): void {
        quickMenu = null;
        quickMenuSize = { w: 0, h: 0 };
    }

    /** 0.10.0 §23.3.1 (B2): opens the quick-create menu at the release point with the container hint line. */
    async function onOpenQuickCreateMenu(menu: { sourceId: string; clientX: number; clientY: number; vx: number; vy: number }): Promise<void> {
        if (confirmState || exportState || helpOpen) {
            return;
        }
        const source = findClassifier(model, menu.sourceId);
        if (!source) {
            return;
        }
        closeCreateMenu();
        closeKindMenu();
        const lang = english ? "en" : "zh";
        const layout = computeClassLayout(model, lang);
        const pkgId = innermostPackageAt(model, layout.pkgBoxes, { x: menu.vx, y: menu.vy });
        quickMenu = { sourceId: menu.sourceId, clientX: menu.clientX, clientY: menu.clientY, vx: menu.vx, vy: menu.vy, pkgId };
        await tick();
        if (!quickMenu) {
            return;
        }
        if (quickMenuEl) {
            const w = quickMenuEl.offsetWidth;
            const h = quickMenuEl.offsetHeight;
            if (w > 0 || h > 0) {
                quickMenuSize = { w, h };
            }
            quickMenuEl.querySelector<HTMLButtonElement>(".uml-create-item")?.focus();
        }
    }

    function onQuickMenuKeyDown(event: KeyboardEvent): void {
        if (!quickMenu) {
            return;
        }
        // Keys inside the menu never leak to the global canvas shortcuts.
        event.stopPropagation();
        if (event.key === "Escape") {
            event.preventDefault();
            closeQuickMenu();
            return;
        }
        const items = Array.from(quickMenuEl?.querySelectorAll<HTMLButtonElement>(".uml-create-item") ?? []);
        if (items.length === 0) {
            return;
        }
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        if (event.key === "ArrowDown") {
            event.preventDefault();
            items[(index + 1) % items.length].focus();
        } else if (event.key === "ArrowUp") {
            event.preventDefault();
            items[(index - 1 + items.length) % items.length].focus();
        } else if (event.key === "Enter") {
            event.preventDefault();
            const item = index >= 0 ? items[index] : items[0];
            const kind = item.getAttribute("data-quick");
            if (kind === "class" || kind === "interface") {
                quickCreateAt(kind);
            }
        }
    }

    /** 0.10.0 §23.3.2 (AC-361): creates the new class / interface + automatic ASSOCIATION in one store.update. */
    function quickCreateAt(kind: "class" | "interface"): void {
        const qm = quickMenu;
        if (!qm) {
            return;
        }
        closeQuickMenu();
        const source = findClassifier(model, qm.sourceId);
        if (!source) {
            return;
        }
        const lang = english ? "en" : "zh";
        const box: { id: string } = { id: "" };
        afterEdit(
            (m) => {
                const res = quickCreateLinkedClassifier(m, qm.sourceId, kind, { x: qm.vx, y: qm.vy }, {
                    lang,
                    className: t("newClassName"),
                    interfaceName: t("newInterfaceName")
                });
                if (res.ok) {
                    box.id = res.id;
                }
            },
            () => (box.id === "" ? null : [`node:${box.id}`])
        );
        if (box.id === "") {
            return;
        }
        selection = { type: "classifier", id: box.id };
        multiSelection = null;
        void focusFormName("classifier");
        const created = model.classifiers.find((c) => c.id === box.id);
        showToast(tf("toastQuickCreated", { name: classifierChipName(created), source: classifierChipName(source) }), 3400);
    }

    /** 0.10.0 §23.3.3 (B6): right-click closes the quick-create menu without creating anything. */
    function onWindowContextMenu(): void {
        if (quickMenu) {
            closeQuickMenu();
        }
    }

    /** Note label drag release: persist layout.notes[id] = {x, y} (world coordinates) + toast. */
    function onCommitNoteLayout(id: string, position: { x: number; y: number }): void {
        store.update((m) => {
            setNoteLayoutOverride(m, id, position);
        });
        showToast(t("toastNoteMoved"), 2800);
    }

    /**
     * v1.7 §14.2 / §14.3: route drag / waypoint drag release → persist layout.relations[id]
     * (rounded / clamped in operations) + toast. 0.9.0 §22.2.4 / AC-315: the same store.update also
     * marks the relation `lineStyle: "bend"`, so dragging any line (auto / straight / bend) switches it to polyline.
     */
    function onCommitRelationRoute(id: string, points: RoutePoint[]): void {
        lastEdgeDown = { t: 0, x: 0, y: 0, id: "" };
        store.update((m) => {
            commitRelationManualRoute(m, id, points);
        });
        showToast(t("toastRelationRouted"), 2800);
    }

    /**
     * v1.7 §14.3: double-click waypoint delete → persist remaining waypoints, or clear the route when none remain.
     * 0.9.0 §22.2.4 / AC-316: remaining > 0 keeps / marks "bend"; the last point clears the route and
     * resets the line style to automatic (same helper as the capture-phase delete path).
     */
    function onDeleteRelationRoutePoint(id: string, remaining: RoutePoint[]): void {
        store.update((m) => {
            commitRelationRoutePointDeletion(m, id, remaining);
        });
        showToast(t(remaining.length === 0 ? "toastRelationRouteReset" : "toastRoutePointDeleted"));
        selection = { type: "relation", id };
    }

    function requestResetLayout(): void {
        if (!hasManualLayout) {
            return;
        }
        if (activeDiagram === "sequence") {
            // v1.17 §25.2 A5 (0.12.0): the sequence view has no manual layout — the button stays disabled.
            return;
        }
        if (activeDiagram === "usecase") {
            askConfirm(
                t("confirmResetUcTitle"),
                [t("confirmResetUcLine")],
                () => {
                    ucCanvasRef?.cancelDrag?.();
                    store.update((m) => {
                        clearUseCaseLayout(m);
                    });
                    showToast(t("resetLayoutDone"));
                },
                t("resetLayout")
            );
            return;
        }
        askConfirm(
            t("resetLayout"),
            [t("resetLayoutConfirmLine")],
            () => {
                discardInlineEdits();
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
    function onDropClassifier(id: string, targetPackageId: string | null, position: ClassifierLayoutOverride, avoid?: AvoidCommit): void {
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
            // v1.8 §17.5: yielded overrides (if the landing spot conflicted) in the same store update.
            applyAvoidOverrides(m, avoid);
        });
        let base: string;
        if (targetPackageId !== null && targetPackageId !== current) {
            base = tf("toastNodeMovedIn", { name, pkg: pkgLabel(targetPackageId) });
        } else if (targetPackageId === null && current !== null) {
            base = tf("toastNodeMovedOut", { name });
        } else {
            base = tf("toastNodeMoved", { name });
        }
        // v1.8 §17.10: no avoidance → the original toast stays byte-identical; otherwise append the suffix.
        showToast(appendAvoidSuffix(base, avoid ? avoidSuffixText(model, avoid.moved) : ""));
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
        const target = exportIssueTarget(issue);
        if (!target) {
            return;
        }
        if (target.diagram === "useCase") {
            if (activeDiagram !== "usecase") {
                setActiveDiagram("usecase");
            }
            const sel = target.selection;
            if (sel.type === "actor" || sel.type === "usecase" || sel.type === "boundary" || sel.type === "relation") {
                ucSelection = { type: sel.type, id: sel.id };
            }
            return;
        }
        if (target.diagram === "sequence") {
            // v1.17 §25.5 / AC-445 (0.12.0): active diagram first (when it still exists) → switch to the
            // sequence view → select the object (diagram / participant / message / note).
            if (target.diagramId && findSeqDiagram(model, target.diagramId)) {
                activeSeqId = target.diagramId;
            }
            if (activeDiagram !== "sequence") {
                setActiveDiagram("sequence");
            }
            const ssel = target.selection;
            if (ssel.type === "seqDiagram" || ssel.type === "seqParticipant" || ssel.type === "seqMessage" || ssel.type === "seqNote") {
                seqSelection = { type: ssel.type, id: ssel.id };
                seqMultiSelection = null;
                seqFocusTarget = null;
            }
            return;
        }
        if (activeDiagram !== "class") {
            setActiveDiagram("class");
        }
        const sel = target.selection;
        if (sel.type === "package" || sel.type === "classifier" || sel.type === "relation" || sel.type === "note") {
            selection = { type: sel.type, id: sel.id };
        }
    }

    function handleExportClick(): void {
        closeKindMenu();
        exitNotePick();
        const gate = checkExportGate(model);
        if (!gate.ok && gate.first) {
            locateIssue(gate.first);
            showToast(tf("exportBlocked", { reason: localizeReason(gate.first.message, english) }));
            return;
        }
        try {
            const result = exportProjectDiagram(model, {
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
                const pageCount = current.pages.length;
                showToast(
                    tf("exportSuccessPages", {
                        file: current.fileName,
                        count: pageCount,
                        pageNoun: noun("exportPageNoun", pageCount),
                        pages: current.pages.map((page) => page.name).join(" + ")
                    }),
                    3600
                );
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
        // v1.13 §22.4.4: silent update check when the panel opens (the
        // controller applies the 30-minute TTL and dedupes concurrent calls).
        void update?.check();
        // A success marker left by the previous instance (kernel reload right
        // after an update) is consumed once. The previous instance may write
        // it just after this one mounts, so check now and once more shortly.
        if (!announceUpdateSuccess()) {
            updateSuccessTimer = setTimeout(() => {
                updateSuccessTimer = null;
                announceUpdateSuccess();
            }, 2000);
        }
        const unsubscribe = subscribeExportRequest(() => {
            handleExportClick();
        });
        if (consumeExportRequest()) {
            handleExportClick();
        }
        // Wheel listeners need { passive: false } so Ctrl/⌘ + wheel can preventDefault and zoom.
        scrollEl?.addEventListener("wheel", onCanvasWheel, { passive: false });
        // Capture-phase blank double-click detection (v0.2.0 §10.1): only on the canvas container.
        scrollEl?.addEventListener("pointerdown", onCanvasPointerDownCapture, true);
        // 0.14.0 §27.7 (AC-505 / AC-513): measure the canvas area now, on window resize and whenever
        // scrollEl changes size (canvas fullscreen, pane hide, system fullscreen, host tab resize).
        measureCanvasArea();
        window.addEventListener("resize", measureCanvasArea);
        if (typeof ResizeObserver !== "undefined" && scrollEl) {
            try {
                canvasAreaObserver = new ResizeObserver(() => measureCanvasArea());
                canvasAreaObserver.observe(scrollEl);
            } catch {
                canvasAreaObserver = null;
            }
        }
        document.addEventListener("mousedown", onDocumentMouseDown);
        // v1.6 §12.7: keep the ⛶ 系统全屏 button state in sync with the browser's fullscreen state.
        document.addEventListener("fullscreenchange", syncSystemFs);
        document.addEventListener("webkitfullscreenchange", syncSystemFs);
        // 0.11.0 §24.2.7 / §24.5: selection snapshots ride on the history entries; the
        //「连线样式」commands dispatch to the last-focused mounted panel.
        store.setViewHooks(undoViewHooks);
        const unregisterCommands = registerUmlCommands(umlCommands);
        return () => {
            unregisterCommands();
            store.setViewHooks(null);
            unsubscribe();
            scrollEl?.removeEventListener("wheel", onCanvasWheel);
            scrollEl?.removeEventListener("pointerdown", onCanvasPointerDownCapture, true);
            window.removeEventListener("resize", measureCanvasArea);
            canvasAreaObserver?.disconnect();
            canvasAreaObserver = null;
            document.removeEventListener("mousedown", onDocumentMouseDown);
            document.removeEventListener("fullscreenchange", syncSystemFs);
            document.removeEventListener("webkitfullscreenchange", syncSystemFs);
            // v1.8 §17.9 (0.5.0 F7): a pending load-avoidance toast is only cancelled here — never
            // consumed — so the instance that replaces this one (tab restore at boot) shows it.
            if (loadAvoidTimer !== null) {
                clearTimeout(loadAvoidTimer);
                loadAvoidTimer = null;
            }
            if (updateSuccessTimer !== null) {
                clearTimeout(updateSuccessTimer);
                updateSuccessTimer = null;
            }
            if (toastTimer !== null) {
                clearTimeout(toastTimer);
                toastTimer = null;
            }
            if (scrollRestoreRaf !== null) {
                cancelAnimationFrame(scrollRestoreRaf);
                scrollRestoreRaf = null;
            }
        };
    });
</script>

<div
    class="uml-model-panel"
    class:uml-canvas-fs={canvasFs}
    class:is-canvas-fs={canvasFs}
    class:uml-tree-hidden={leftHidden}
    class:uml-form-hidden={rightHidden}
    bind:this={panelEl}
    onfocusout={onPanelFocusOut}
>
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
            <ProjectSwitcher
                bind:this={switcher}
                projects={storeState.projects}
                activeProjectId={storeState.activeProjectId}
                currentName={model.name}
                switching={storeState.switching}
                onNameInput={onModelName}
                onSwitch={(id) => void onProjectSwitch(id)}
                onRename={(id, name) => void onProjectRename(id, name)}
                onCopy={(id) => void onProjectCopy(id)}
                onDelete={onProjectDeleteRequest}
                onCreate={() => void onProjectCreate()}
                onMenuOpen={exitNotePick}
            />
            <div class="uml-view-tabs" role="tablist" aria-label={t("viewTabsAria")} data-testid="view-tabs">
                <button
                    id="uml-tab-class"
                    class="uml-view-tab"
                    class:is-on={activeDiagram === "class"}
                    type="button"
                    role="tab"
                    data-view="class"
                    data-testid="view-tab-class"
                    aria-selected={activeDiagram === "class" ? "true" : "false"}
                    tabindex={activeDiagram === "class" ? 0 : -1}
                    onclick={() => setActiveDiagram("class")}
                    onkeydown={(event) => onViewTabKeyDown(event, "class")}>{t("viewTabClass")}</button
                >
                <button
                    id="uml-tab-usecase"
                    class="uml-view-tab"
                    class:is-on={activeDiagram === "usecase"}
                    type="button"
                    role="tab"
                    data-view="usecase"
                    data-testid="view-tab-usecase"
                    aria-selected={activeDiagram === "usecase" ? "true" : "false"}
                    tabindex={activeDiagram === "usecase" ? 0 : -1}
                    onclick={() => setActiveDiagram("usecase")}
                    onkeydown={(event) => onViewTabKeyDown(event, "usecase")}>{t("viewTabUseCase")}</button
                >
                <button
                    id="uml-tab-sequence"
                    class="uml-view-tab"
                    class:is-on={activeDiagram === "sequence"}
                    type="button"
                    role="tab"
                    data-view="sequence"
                    data-testid="view-tab-sequence"
                    aria-selected={activeDiagram === "sequence" ? "true" : "false"}
                    tabindex={activeDiagram === "sequence" ? 0 : -1}
                    onclick={() => setActiveDiagram("sequence")}
                    onkeydown={(event) => onViewTabKeyDown(event, "sequence")}>{t("viewTabSequence")}</button
                >
            </div>
            <span class="uml-save" data-testid="save-status" data-state={saveState} title={storeState.error || ""}>
                {saveText}
                {#if storeState.error}
                    <button class="uml-btn sm" type="button" data-testid="save-retry" onclick={() => void store.flush()}>{t("retry")}</button>
                {/if}
            </span>
        </div>
        <div class="uml-top-actions">
            <UpdateNoticeButton state={updateState} onUpdate={() => void handlePluginUpdate()} />
            <button id="uml-btn-help" class="uml-btn ghost" type="button" onclick={openHelp}>{t("btnHelp")}</button>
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
            {ucSelection}
            seqSelection={seqSelection}
            activeSeqId={activeSeqId ?? activeSeqDiagram?.id ?? null}
            {activeDiagram}
            collapsed={collapsedTree}
            onSelect={setSelection}
            onSelectUc={onTreeSelectUc}
            onSelectSeq={onTreeSelectSeq}
            onActivateCat={(view) => setActiveDiagram(view)}
            onToggle={toggleTreeKey}
            onAddPackage={addTopPackage}
            onAddClass={addClassInContext}
            onAddInterface={addInterfaceInContext}
            onAddActor={onAddUcActor}
            onAddUseCase={onAddUcUseCase}
            onAddBoundary={onAddUcBoundary}
            onAddSeqDiagram={addSeqDiagram}
            onAddSeqParticipant={addSeqParticipantAction}
            onAddSeqMessage={addSeqMessageAction}
        />

        <section class="uml-pane uml-canvas-pane" aria-label={canvasAriaText} data-view={activeDiagram}>
            <div class="uml-canvas-cap">
                <span id="uml-canvas-caption" data-testid="canvas-caption">
                    {canvasCaptionText}
                </span>
                {#if notePick}
                    <div class="uml-note-pick-hint" role="status" data-testid="note-pick-hint">{t("notePickHint")}</div>
                {/if}
                {#if multiActiveCount >= 2}
                    <div class="uml-note-pick-hint" role="status" data-testid="multi-hint">{multiHintText}</div>
                {/if}
                <div class="uml-cap-right">
                    <span class="uml-cap-hint" title={canvasHintTitle}>{canvasHintText}</span>
                    <div class="uml-zoom-tools" role="toolbar" aria-label={t("zoomToolbarAria")}>
                        <button
                            id="uml-zoom-out"
                            class="uml-zoom-btn"
                            type="button"
                            disabled={activeEmpty || zoomAtMin}
                            title={t("zoomOutTitle")}
                            aria-label={t("zoomOut")}
                            onclick={() => void zoomStep(-1)}>−</button
                        >
                        <button
                            id="uml-zoom-pct"
                            class="uml-zoom-pct"
                            type="button"
                            data-testid="zoom-pct"
                            disabled={activeEmpty}
                            title={t("zoomResetTitle")}
                            aria-label={tf("zoomPctAria", { pct: zoomPct })}
                            onclick={() => void zoomReset100()}>{zoomPct}</button
                        >
                        <button
                            id="uml-zoom-in"
                            class="uml-zoom-btn"
                            type="button"
                            disabled={activeEmpty || zoomAtMax}
                            title={t("zoomInTitle")}
                            aria-label={t("zoomIn")}
                            onclick={() => void zoomStep(1)}>＋</button
                        >
                        <button
                            id="uml-zoom-fit"
                            class="uml-btn ghost sm"
                            type="button"
                            disabled={activeEmpty}
                            title={t("zoomFitTitle")}
                            onclick={() => void zoomFit()}>{t("zoomFit")}</button
                        >
                        <button
                            id="uml-reset-layout"
                            class="uml-btn ghost sm"
                            type="button"
                            disabled={activeDiagram === "sequence" ? true : !hasManualLayout}
                            title={activeDiagram === "usecase" ? t("confirmResetUcTitle") : t("resetLayoutTitle")}
                            onclick={requestResetLayout}>{t("resetLayout")}</button
                        >
                        <button
                            id="btn-pane-left"
                            class="uml-btn ghost sm uml-pane-btn"
                            class:is-on={leftHidden}
                            type="button"
                            data-testid="btn-pane-left"
                            aria-pressed={leftHidden ? "false" : "true"}
                            aria-controls="uml-tree-pane"
                            aria-label={leftHidden ? t("paneLeftShowTitle") : t("paneLeftHideTitle")}
                            title={leftHidden ? t("paneLeftShowTitle") : t("paneLeftHideTitle")}
                            onclick={() => togglePane("left")}>{leftHidden ? t("paneLeftShow") : t("paneLeft")}</button
                        >
                        <button
                            id="btn-pane-right"
                            class="uml-btn ghost sm uml-pane-btn"
                            class:is-on={rightHidden}
                            type="button"
                            data-testid="btn-pane-right"
                            aria-pressed={rightHidden ? "false" : "true"}
                            aria-controls="uml-form"
                            aria-label={rightHidden ? t("paneRightShowTitle") : t("paneRightHideTitle")}
                            title={rightHidden ? t("paneRightShowTitle") : t("paneRightHideTitle")}
                            onclick={() => togglePane("right")}>{rightHidden ? t("paneRightShow") : t("paneRight")}</button
                        >
                        {#if canvasFs}
                            <span class="uml-canvas-fs-hint" id="uml-canvas-fs-hint" data-testid="canvas-fs-hint" role="status">{t("canvasFsHint")}</span>
                        {/if}
                        <button
                            id="uml-btn-canvas-fs"
                            class="uml-btn ghost sm uml-canvas-fs-btn"
                            class:is-on={canvasFs}
                            type="button"
                            data-testid="btn-canvas-fs"
                            aria-pressed={canvasFs ? "true" : "false"}
                            aria-label={canvasFs ? t("canvasFsAriaExit") : t("canvasFsAriaEnter")}
                            title={canvasFs ? t("canvasFsTitleExit") : t("canvasFsTitleEnter")}
                            onclick={() => setCanvasFs(!canvasFs)}>{canvasFs ? t("btnCanvasFsExit") : t("btnCanvasFs")}</button
                        >
                        {#if canvasFs}
                            <button
                                id="uml-btn-system-fs"
                                class="uml-btn ghost sm"
                                type="button"
                                data-testid="btn-system-fs"
                                aria-pressed={systemFs ? "true" : "false"}
                                title={t("systemFsTitle")}
                                onclick={toggleSystemFs}>{systemFs ? t("btnSystemFsExit") : t("btnSystemFs")}</button
                            >
                        {/if}
                    </div>
                </div>
            </div>
            <div class="uml-canvas-scroll" class:is-note-pick={notePick} class:is-paper-fill={activeDiagram !== "class" && !activeEmpty} bind:this={scrollEl}>
                <div class="uml-canvas-stage">
                    {#if activeEmpty}
                        {#if activeDiagram === "class"}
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
                        {:else if activeDiagram === "usecase"}
                        <div class="uml-empty-state" data-testid="uc-empty-state" data-view="usecase">
                            <div class="uml-empty-ico" aria-hidden="true">✦</div>
                            <h4>{t("ucEmptyTitle")}</h4>
                            <p>{t("ucEmptyDesc")}</p>
                            <div class="uml-empty-acts">
                                <button id="uml-empty-add-actor" class="uml-btn primary" type="button" data-testid="uc-empty-add" onclick={createUcActor}>
                                    {t("ucEmptyAddActor")}
                                </button>
                                <button id="uml-uc-empty-sample" class="uml-btn" type="button" data-testid="uc-empty-sample" onclick={requestLoadSample}>
                                    {t("emptySample")}
                                </button>
                            </div>
                        </div>
                        {:else}
                        <div class="uml-empty-state" data-testid="seq-empty-state" data-view="sequence">
                            <div class="uml-empty-ico" aria-hidden="true">✦</div>
                            <h4>{t("seqEmptyTitle")}</h4>
                            <p>{t("seqEmptyDesc")}</p>
                            <div class="uml-empty-acts">
                                <button id="uml-seq-empty-add" class="uml-btn primary" type="button" data-testid="seq-empty-add" onclick={addSeqDiagram}>
                                    {t("seqEmptyAdd")}
                                </button>
                                <button id="uml-seq-empty-sample" class="uml-btn" type="button" data-testid="seq-empty-sample" onclick={requestLoadSample}>
                                    {t("emptySample")}
                                </button>
                            </div>
                        </div>
                        {/if}
                    {:else}
                        <div class="uml-canvas-wrap">
                            {#if activeDiagram === "class"}
                            <ClassPreview
                                model={displayModel}
                                {selection}
                                {zoom}
                                interactive={!confirmState && !helpOpen && !exportState}
                                onSelect={setSelection}
                                onLink={onLink}
                                onDropClassifier={onDropClassifier}
                                onCommitClassifierLayout={onCommitClassifierLayout}
                                onCommitPackageLayout={onCommitPackageLayout}
                                onCommitNoteLayout={onCommitNoteLayout}
                                onCommitRelationRoute={onCommitRelationRoute}
                                onDeleteRelationRoutePoint={onDeleteRelationRoutePoint}
                                onToast={showToast}
                                onDraggingChange={(value) => {
                                    canvasDragging = value;
                                    if (value) {
                                        releasePanelInputFocus();
                                    }
                                }}
                                onMarqueeStart={resetAllPointerTimers}
                                multiSelection={activeClassMulti}
                                onMultiChange={onClassMultiChange}
                                onMultiClear={onClassMultiClear}
                                onOpenQuickCreateMenu={(menu) => void onOpenQuickCreateMenu(menu)}
                                onGroupMoveCommit={onClassGroupMoveCommit}
                                onMarqueeChange={onClassMarqueeChange}
                                onMarqueeClear={onClassMarqueeClear}
                            />
                            {#if renameUi && renameGeometry}
                                <div
                                    class={`inline-rename-wrap type-${renameGeometry.kind}`}
                                    class:is-invalid={renameError}
                                    id="inline-rename-wrap"
                                    bind:this={renameWrapEl}
                                    style={`left:${renameGeometry.left}px;top:${renameGeometry.top}px;width:${renameGeometry.width}px;height:${renameGeometry.height}px`}
                                >
                                    <input
                                        id="inline-rename"
                                        class="inline-rename"
                                        type="text"
                                        maxlength={RENAME_MAX}
                                        autocomplete="off"
                                        spellcheck="false"
                                        bind:this={renameInputEl}
                                        data-rename-type={renameUi.type}
                                        data-rename-id={renameUi.id}
                                        aria-label={renameAriaText}
                                        aria-invalid={renameError ? "true" : "false"}
                                        aria-describedby="inline-rename-err"
                                        style={`font-size:${renameGeometry.fontSize}px`}
                                        oninput={onRenameInputEvent}
                                        onkeydown={onRenameKeyDown}
                                        onblur={onRenameBlur}
                                    />
                                    <div id="inline-rename-err" class="inline-rename-err" role="alert" hidden={!renameError}>{t("nameRequired")}</div>
                                </div>
                            {/if}
                            {#if memberUi && memberGeometry}
                                <div
                                    class={`inline-member-wrap list-${memberUi.list}`}
                                    id="inline-member-wrap"
                                    style={`left:${memberGeometry.left}px;top:${memberGeometry.top}px;width:${memberGeometry.width}px;height:${memberGeometry.height}px`}
                                >
                                    <input
                                        id="inline-member"
                                        class="inline-member"
                                        type="text"
                                        autocomplete="off"
                                        spellcheck="false"
                                        bind:this={memberInputEl}
                                        data-member-node={memberUi.nodeId}
                                        data-member-list={memberUi.list}
                                        aria-label={memberAriaText}
                                        placeholder={memberPlaceholderText}
                                        style={`font-size:${memberGeometry.fontSize}px`}
                                        onkeydown={onMemberKeyDown}
                                        onblur={onMemberBlur}
                                    />
                                </div>
                            {/if}
                            {#if noteUi && noteGeometry}
                                <div
                                    class="inline-note-wrap"
                                    class:is-invalid={noteError}
                                    id="inline-note-wrap"
                                    bind:this={noteWrapEl}
                                    style={`left:${noteGeometry.left}px;top:${noteGeometry.top}px;width:${noteGeometry.width}px;height:${noteGeometry.height}px`}
                                >
                                    <input
                                        id="inline-note"
                                        class="inline-note"
                                        type="text"
                                        maxlength={NOTE_MAX}
                                        autocomplete="off"
                                        spellcheck="false"
                                        bind:this={noteInputEl}
                                        data-note-id={noteUi.id}
                                        aria-label={t("editNoteAria")}
                                        aria-invalid={noteError ? "true" : "false"}
                                        aria-describedby="inline-note-err"
                                        style={`font-size:${noteGeometry.fontSize}px`}
                                        oninput={onNoteInputEvent}
                                        onkeydown={onNoteKeyDown}
                                        onblur={onNoteBlur}
                                    />
                                    <div id="inline-note-err" class="inline-note-err" role="alert" hidden={!noteError}>{t("noteRequired")}</div>
                                </div>
                            {/if}
                            {:else if activeDiagram === "usecase"}
                            <UseCaseCanvas
                                bind:this={ucCanvasRef}
                                useCase={model.useCase ?? { actors: [], boundaries: [], useCases: [], relations: [] }}
                                selection={ucSelection}
                                {zoom}
                                areaW={canvasArea.w}
                                areaH={canvasArea.h}
                                interactive={!confirmState && !helpOpen && !exportState}
                                onSelect={setUcSelection}
                                onMoveCommit={onUcMoveCommit}
                                onLinkCreated={onUcLinkCreated}
                                onOpenCreateMenu={onUcOpenCreateMenu}
                                onOpenKindPicker={(pick) => void openUcKindMenu(pick.relationId, pick.clientX, pick.clientY)}
                                onToast={(message, ms) => showToast(message, ms)}
                                onRenameCommit={onUcRenameCommit}
                                onDraggingChange={(value) => {
                                    ucDragging = value;
                                    if (value) {
                                        releasePanelInputFocus();
                                    }
                                }}
                                onMarqueeStart={resetAllPointerTimers}
                                onBoundaryCommit={onUcBoundaryCommit}
                                multiSelection={activeUcMulti}
                                onMultiChange={onUcMultiChange}
                                onGroupMoveCommit={onUcGroupMoveCommit}
                                onMarqueeChange={onUcMarqueeChange}
                            />
                            {:else if activeSeqDiagram}
                            <SequencePreview
                                bind:this={seqCanvasRef}
                                diagram={activeSeqDiagram}
                                model={model}
                                selection={seqSelection}
                                {zoom}
                                areaW={canvasArea.w}
                                areaH={canvasArea.h}
                                interactive={!confirmState && !helpOpen && !exportState && !seqDragging}
                                onSelect={setSeqSelection}
                                onCreateMessage={onSeqCreateMessage}
                                onReorderParticipant={onSeqReorderParticipant}
                                onReorderMessage={onSeqReorderMessage}
                                onResizeLifeline={onSeqResizeLifeline}
                                onDraggingChange={(value) => {
                                    seqDragging = value;
                                    if (value) {
                                        releasePanelInputFocus();
                                    }
                                }}
                                multiSelection={activeSeqMulti}
                                onMultiChange={onSeqMarqueeChange}
                                onMarqueeStart={resetAllPointerTimers}
                                onToast={(message) => showToast(message)}
                            />
                            {/if}
                        </div>
                    {/if}
                </div>
            </div>
            <div class="uml-toast" class:show={toastMsg !== ""} role="status" aria-live="polite" data-testid="toast">{toastMsg}</div>
        </section>

        <aside id="uml-form" class="uml-pane uml-form-pane" aria-label={t("formAria")}>
            {#if activeDiagram === "sequence"}
                {#key `${activeSeqDiagram?.id ?? "none"}:${seqSelection ? `${seqSelection.type}:${seqSelection.id}` : "model"}`}
                    <SequenceForms
                        bind:this={seqFormRef}
                        {store}
                        selection={seqSelection}
                        activeSeqId={activeSeqDiagram?.id ?? null}
                        commitEdit={seqCommit}
                        onSelect={setSeqSelection}
                        onSwitchDiagram={switchSeqDiagram}
                        onToast={showToast}
                        onModelName={onModelName}
                        onLoadSample={requestLoadSample}
                        onClear={requestClearModel}
                        onDeleteDiagram={openDeleteSeqDiagramConfirm}
                        onDeleteParticipant={openDeleteSeqParticipantConfirm}
                        onDeleteMessage={openDeleteSeqMessageConfirm}
                        onDeleteNote={deleteSeqNoteAction}
                        onAddDiagram={addSeqDiagram}
                        onAddNote={addSeqNoteAction}
                        onChainFrom={onSeqChainFrom}
                        onAppendReply={onSeqAppendReply}
                    />
                {/key}
            {:else if activeDiagram === "usecase"}
                {#key ucSelection ? `${ucSelection.type}:${ucSelection.id}` : "model"}
                    <UseCaseForms
                        bind:this={ucFormRef}
                        {store}
                        selection={ucSelection}
                        commitEdit={afterUcEdit}
                        onSelect={setUcSelection}
                        onToast={showToast}
                        onModelName={onModelName}
                        onLoadSample={requestLoadSample}
                        onClear={requestClearModel}
                        onDuplicate={onUcDuplicate}
                        onDeleteActor={(id) => openDeleteConfirmLine("actor", id)}
                        onDeleteUseCase={(id) => openDeleteConfirmLine("usecase", id)}
                        onDeleteBoundary={openDeleteBoundaryConfirm}
                        onDeleteRelation={openDeleteRelationConfirm}
                        onAddUseCaseHere={onAddUcUseCaseHere}
                    />
                {/key}
            {:else if selectedPackage}
                {#key selectedPackage.id}
                    <PackageForm
                        bind:this={packageForm}
                        {store}
                        packageId={selectedPackage.id}
                        commitEdit={afterEdit}
                        onAddChild={onPackageAddChild}
                        onDelete={requestDeletePackage}
                        onToast={showToast}
                        onSelectNote={onSelectNote}
                        onAddNote={() => addNoteToTarget("package", selectedPackage.id)}
                    />
                {/key}
            {:else if selectedClassifier}
                {#key selectedClassifier.id}
                    <ClassifierForm
                        bind:this={classifierForm}
                        {store}
                        classifierId={selectedClassifier.id}
                        commitEdit={afterEdit}
                        onToast={showToast}
                        onSelectRelation={onSelectRelation}
                        onDuplicate={onDuplicateClassifier}
                        onDelete={requestDeleteClassifier}
                        onSelectNote={onSelectNote}
                        onAddNote={() => addNoteToTarget("classifier", selectedClassifier.id)}
                    />
                {/key}
            {:else if selectedRelation}
                {#key selectedRelation.id}
                    <RelationForm
                        {store}
                        relationId={selectedRelation.id}
                        commitEdit={afterEdit}
                        onToast={showToast}
                        onDelete={requestDeleteRelation}
                        onSelectClassifier={onSelectClassifierFromRelation}
                        onSelectNote={onSelectNote}
                        onAddNote={() => addNoteToTarget("relation", selectedRelation.id)}
                    />
                {/key}
            {:else if selectedNote}
                {#key selectedNote.id}
                    <NoteForm
                        {store}
                        noteId={selectedNote.id}
                        autofocus={noteFocusId === selectedNote.id}
                        onToast={showToast}
                        onSelectTarget={onSelectNoteTarget}
                        onDelete={requestDeleteNote}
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

    {#if createMenu}
        <div
            class="uml-create-menu"
            role="menu"
            aria-label={t("createMenuAria")}
            tabindex="-1"
            data-testid="create-menu"
            style={`left:${createMenuPos.left}px;top:${createMenuPos.top}px`}
            bind:this={createMenuEl}
            onkeydown={onCreateMenuKeyDown}
        >
            <div class="uml-create-target" data-testid="create-target">
                {#if createMenu.view === "usecase"}
                    {createMenu.boundaryId
                        ? tf("ucCreateMenuInBoundary", { boundary: boundaryTreeName(findBoundary(model, createMenu.boundaryId) ?? { name: "" }) })
                        : t("ucCreateMenuOutside")}
                {:else}
                    {createMenu.pkgId !== null ? tf("createMenuInPkg", { pkg: pkgDisplayName(createMenu.pkgId) }) : t("createMenuTop")}
                {/if}
            </div>
            {#if createMenu.view === "usecase"}
                <button class="uml-create-item" type="button" role="menuitem" data-create="actor" onclick={() => createUcFromMenu("actor")}>
                    <span class="uml-create-ico uc-actor" aria-hidden="true">A</span><span>{t("ucLegendActor")}</span>
                </button>
                <button class="uml-create-item" type="button" role="menuitem" data-create="usecase" onclick={() => createUcFromMenu("usecase")}>
                    <span class="uml-create-ico uc-usecase" aria-hidden="true">U</span><span>{t("ucLegendUseCase")}</span>
                </button>
                <button class="uml-create-item" type="button" role="menuitem" data-create="boundary" onclick={() => createUcFromMenu("boundary")}>
                    <span class="uml-create-ico uc-boundary" aria-hidden="true">B</span><span>{t("treeSubBoundary")}</span>
                </button>
            {:else}
                <button class="uml-create-item" type="button" role="menuitem" data-create="class" onclick={() => createFromMenu("class")}>
                    <span class="uml-create-ico class" aria-hidden="true">C</span><span>{t("createMenuClass")}</span>
                </button>
                <button class="uml-create-item" type="button" role="menuitem" data-create="interface" onclick={() => createFromMenu("interface")}>
                    <span class="uml-create-ico interface" aria-hidden="true">I</span><span>{t("createMenuInterface")}</span>
                </button>
                <button class="uml-create-item" type="button" role="menuitem" data-create="pkg" onclick={() => createFromMenu("pkg")}>
                    <span class="uml-create-ico pkg" aria-hidden="true">P</span><span>{t("createMenuPackage")}</span>
                </button>
                <!-- v0.9.0 §22.3.3 / §22.3.4 (B2 / B3): 4th item「＋ 添加备注」— inside a package it attaches to
                     that package; at the top level it enters the click-to-attach pick state; greyed at MAX_NOTES. -->
                <div class="uml-create-sep" aria-hidden="true"></div>
                <button
                    class="uml-create-item uml-create-note-item"
                    class:is-disabled={notesFull}
                    type="button"
                    role="menuitem"
                    data-create="note"
                    data-testid="create-note-item"
                    aria-disabled={notesFull ? "true" : undefined}
                    disabled={notesFull}
                    title={notesFull ? t("noteLimitTitle") : undefined}
                    onclick={chooseNoteFromCreateMenu}
                >
                    <span class="uml-create-ico note" aria-hidden="true">✎</span><span>{t("addNote")}</span>
                </button>
            {/if}
        </div>
    {/if}

    {#if quickMenu}
        <div
            class="uml-create-menu"
            role="menu"
            aria-label={tf("quickCreateTitle", { name: classifierChipName(findClassifier(model, quickMenu.sourceId)) })}
            tabindex="-1"
            data-testid="quick-create-menu"
            data-mode="quick"
            style={`left:${quickMenuPos.left}px;top:${quickMenuPos.top}px`}
            bind:this={quickMenuEl}
            onkeydown={onQuickMenuKeyDown}
            onmousedown={(event) => event.stopPropagation()}
            oncontextmenu={(event) => {
                event.preventDefault();
                closeQuickMenu();
            }}
        >
            <div class="uml-create-target" data-testid="quick-create-target">
                {tf("quickCreateTitle", { name: classifierChipName(findClassifier(model, quickMenu.sourceId)) })}
            </div>
            <div class="uml-create-sub" data-testid="quick-create-sub">
                {quickMenu.pkgId !== null ? tf("createMenuInPkg", { pkg: pkgDisplayName(quickMenu.pkgId) }) : t("createMenuTop")}
            </div>
            <button class="uml-create-item" type="button" role="menuitem" data-quick="class" data-testid="quick-create-class" onclick={() => quickCreateAt("class")}>
                <span class="uml-create-ico class" aria-hidden="true">C</span><span>{t("createMenuClass")}</span>
            </button>
            <button class="uml-create-item" type="button" role="menuitem" data-quick="interface" data-testid="quick-create-interface" onclick={() => quickCreateAt("interface")}>
                <span class="uml-create-ico interface" aria-hidden="true">I</span><span>{t("createMenuInterface")}</span>
            </button>
        </div>
    {/if}

    {#if kindMenu}
        <div
            class="uml-kind-menu"
            role="menu"
            aria-label={tf("edgeKindPickerAria", { from: kindMenu.fromName, to: kindMenu.toName })}
            tabindex="-1"
            data-testid="kind-menu"
            style={`left:${kindMenuPos.left}px;top:${kindMenuPos.top}px`}
            bind:this={kindMenuEl}
            onmousedown={(event) => event.preventDefault()}
            onkeydown={onKindMenuKeyDown}
            onfocusout={onKindMenuFocusOut}
        >
            <div class="uml-kind-head">
                <span class="uml-kind-title">{t("edgeKindPickerTitle")}</span>
                <span class="uml-kind-target" data-testid="kind-target">{kindMenu.fromName} → {kindMenu.toName}</span>
            </div>
            {#each kindMenu.options as option (option.kind)}
                <button
                    class="uml-kind-item"
                    class:is-current={option.current}
                    class:is-disabled={option.duplicate}
                    type="button"
                    role="menuitemradio"
                    tabindex="-1"
                    aria-checked={option.current ? "true" : "false"}
                    aria-disabled={option.duplicate ? "true" : undefined}
                    title={option.duplicate ? tf("edgeKindDuplicateTitle", { kind: shortKindLabel(option.kind) }) : undefined}
                    data-kind={option.kind}
                    onclick={() => onKindItemClick(option)}
                >
                    <span class="uml-kind-glyph" aria-hidden="true">{@html kindGlyphSvg(option.kind)}</span>
                    <span class="uml-kind-name">{shortKindLabel(option.kind)}</span>
                    {#if option.current}<span class="uml-kind-chk" aria-hidden="true">✓</span>{/if}
                    {#if option.duplicate}<span class="uml-kind-note">{t("edgeKindDuplicateNote")}</span>{/if}
                </button>
            {/each}
            {#if kindMenu.domain === "class"}
                <!-- v0.9.0 §22.3.2 (B1): class relation picker bottom — separator + plain 「＋ 添加备注」 item
                     (role=menuitem, no radio semantics); use case pickers never render it; greyed at MAX_NOTES. -->
                <div class="uml-kind-sep" aria-hidden="true"></div>
                <button
                    class="uml-kind-item uml-kind-note-item"
                    class:is-disabled={notesFull}
                    type="button"
                    role="menuitem"
                    tabindex="-1"
                    data-kind="__note"
                    data-testid="kind-note-item"
                    aria-disabled={notesFull ? "true" : undefined}
                    disabled={notesFull}
                    title={notesFull ? t("noteLimitTitle") : undefined}
                    onclick={onKindNoteClick}
                >
                    <span class="uml-kind-name">{t("addNote")}</span>
                </button>
            {/if}
        </div>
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

<svelte:window
    onkeydown={onWindowKeydown}
    onkeyup={onWindowKeyup}
    oncontextmenu={onWindowContextMenu}
    onpointerdown={onWindowPointerDown}
    onfocusin={onWindowFocusIn}
/>
