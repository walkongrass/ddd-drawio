<script lang="ts">
    import { onMount, tick, untrack } from "svelte";
    import { isEnglish, noun, t, tf } from "@/i18n";
    import { legalizeModel } from "@/model/drawio/avoidance";
    import { CLASS_GEOM, computeClassLayout } from "@/model/drawio/classLayout";
    import { findFreeSpot, innermostPackageAt } from "@/model/drawio/placement";
    import { removeRoutePoint } from "@/model/drawio/routeEdit";
    import { checkExportGate } from "@/model/drawio/classExport";
    import { exportProjectDiagram, type ProjectExportResult } from "@/model/drawio/projectExport";
    import {
        addClassifier,
        addMemberLines,
        addNote,
        addPackage,
        addRelation,
        classifierDeleteImpact,
        clearLayoutOverrides,
        clearRelationRouteOverride,
        contextPackageId,
        deleteClassifier,
        deleteNote,
        deletePackage,
        deleteRelation,
        duplicateClassifier,
        moveClassifier,
        noteDeleteImpact,
        packageStats,
        setClassifierLayoutOverride,
        setNoteLayoutOverride,
        setPackageLayoutOverride,
        setRelationRouteOverride,
        updateNote,
        updateRelation,
        type RelationResult,
        type Selection
    } from "@/model/uml/operations";
    import { createSampleModel } from "@/model/uml/sample";
    import {
        LIMITS,
        createEmptyModel,
        type Classifier,
        type ClassifierLayoutOverride,
        type MemberLine,
        type Model,
        type Note,
        type NoteTargetKind,
        type PackageLayoutOverride,
        type RelationKind,
        type RoutePoint
    } from "@/model/uml/types";
    import {
        allowedRelationKinds,
        duplicateRelationMessage,
        findDuplicateRelation,
        relationEndpointError,
        type ValidationIssue
    } from "@/model/uml/validate";
    import { consumeExportRequest, subscribeExportRequest } from "@/stores/exportBus";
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
    import { classifierChipName, classifierTreeName, packageTreeName, relShort } from "@/ui/display";
    import {
        appendAvoidSuffix,
        avoidSuffixText,
        avoidToastText,
        AVOID_LOAD_TOAST_DELAY_MS,
        AVOID_LOAD_TOAST_MS,
        type AvoidCommit,
        type EditActive,
        type EditOutcome
    } from "@/ui/avoid";
    import { localizeNotice, localizeReason } from "@/ui/reasonI18n";
    import { copyTextToClipboard, saveBlobFile, type SaveDeps } from "@/ui/saveFile";
    import { ZOOM_MAX, ZOOM_MIN, clampZoom, clientToViewPoint, fitZoom, stepZoom, wheelZoom, zoomPercent } from "@/ui/zoom";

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
    let exportState = $state<ProjectExportResult | null>(null);
    let exportError = $state("");
    let exportBusy = $state(false);
    let helpOpen = $state(false);
    let noticeDismissed = $state(false);
    let toastMsg = $state("");
    let toastTimer: ReturnType<typeof setTimeout> | null = null;
    /** v1.8 §17.9: deferred toast for a project legalised on load (shown shortly after the panel appears). */
    let loadAvoidTimer: ReturnType<typeof setTimeout> | null = null;
    let packageForm: any = $state();
    let classifierForm: any = $state();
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

    // ---- v0.2.0 §10.1 / §10.2: double-click on blank canvas → create menu (class / interface / package) ----
    interface CreateMenuState {
        /** Pointer position at the second click (viewport client coordinates). */
        clientX: number;
        clientY: number;
        /** Double-click point in view / page coordinates (already ÷ zoom). */
        vx: number;
        vy: number;
        /** Innermost package under the double-click point (null = unassigned / top level). */
        pkgId: string | null;
    }
    let createMenu = $state<CreateMenuState | null>(null);
    let createMenuEl = $state<HTMLDivElement | undefined>();
    let createMenuSize = $state({ w: 0, h: 0 });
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
        kind: RelationKind;
        current: boolean;
        /** Another relation with the same kind and direction already exists → greyed out, not clickable. */
        duplicate: boolean;
    }
    interface KindMenuState {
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

    const selectedPackage = $derived(selection?.type === "package" ? model.packages.find((item) => item.id === selection?.id) ?? null : null);
    const selectedClassifier = $derived(
        selection?.type === "classifier" ? model.classifiers.find((item) => item.id === selection?.id) ?? null : null
    );
    const selectedRelation = $derived(selection?.type === "relation" ? model.relations.find((item) => item.id === selection?.id) ?? null : null);
    const selectedNote = $derived(selection?.type === "note" ? (model.notes ?? []).find((item) => item.id === selection?.id) ?? null : null);
    const isEmptyModel = $derived(model.packages.length === 0 && model.classifiers.length === 0);
    const hasManualLayout = $derived(
        Object.keys(model.layout?.packages ?? {}).length > 0 ||
            Object.keys(model.layout?.classifiers ?? {}).length > 0 ||
            Object.keys(model.layout?.notes ?? {}).length > 0 ||
            Object.keys(model.layout?.relations ?? {}).length > 0
    );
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
        // v1.9 §18: a picker whose relation no longer exists closes (deleted / model replaced).
        const km = kindMenu;
        if (km && !model.relations.some((item) => item.id === km.relationId)) {
            closeKindMenu();
        }
        // v1.5 §11.4: a cascade delete removes notes — clear a stale note selection.
        const sel = selection;
        if (sel?.type === "note" && !(model.notes ?? []).some((item) => item.id === sel.id)) {
            selection = null;
        }
    });

    // ---- v1.9 §19 (0.6.0): model tree collapse / expand — pure view state, never persisted ----
    const UNASSIGNED_TREE_KEY = "group:__unassigned__";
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
                return [UNASSIGNED_TREE_KEY];
            }
            return pushAncestors(node.packageId);
        }
        if (sel.type === "package") {
            const pkg = model.packages.find((item) => item.id === sel.id);
            if (!pkg || pkg.parentId === null) {
                return chain;
            }
            return pushAncestors(pkg.parentId);
        }
        return chain;
    }

    const selectedAncestorKeys = $derived.by(() => ancestorTreeKeysForSelection(selection));
    let lastRevealedSelection: Selection | null | undefined = undefined;
    let lastRevealedKeySig = "";
    /**
     * v1.9 §19.5 selection reveal: runs when the selection changes (every select sets a fresh
     * Selection object — re-clicking the same object reveals again) or when the model changes the
     * selected object's ancestor chain (e.g. moving it into another package). Collapsing a package
     * manually (toggleTreeKey) never touches selection / the chain, so a manual collapse of the
     * selected object's package is kept; unrelated edits leave the chain signature unchanged.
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
        helpOpen = true;
    }

    // ---- Double-click on blank canvas → create menu (v0.2.0 §10.1 / §10.2, AC-57–60) ----

    function pkgDisplayName(pid: string): string {
        const pkg = model.packages.find((item) => item.id === pid);
        return pkg ? packageTreeName(pkg) : t("unnamedPackage");
    }

    async function openCreateMenu(clientX: number, clientY: number, vx: number, vy: number, pkgId: string | null): Promise<void> {
        createMenu = { clientX, clientY, vx, vy, pkgId };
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

    function closeCreateMenu(): void {
        createMenu = null;
        createMenuSize = { w: 0, h: 0 };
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
    function kindGlyphSvg(kind: RelationKind): string {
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
        } else if (kind === "DEPENDENCY") {
            el = ln(1, 38, true) + '<path d="M38 3 L47 8 L38 13" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>';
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
        chooseKind(option.kind);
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
            const kind = item.getAttribute("data-kind") as RelationKind | null;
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
                    if (remaining.length === 0) {
                        store.update((m) => {
                            clearRelationRouteOverride(m, hit.relationId);
                        });
                        showToast(t("toastRelationRouteReset"));
                    } else {
                        store.update((m) => {
                            setRelationRouteOverride(m, hit.relationId, remaining);
                        });
                        showToast(t("toastRoutePointDeleted"));
                    }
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
        const items = Array.from(createMenuEl?.querySelectorAll<HTMLButtonElement>(".uml-create-item") ?? []);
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
            if (kind === "class" || kind === "interface" || kind === "pkg") {
                createFromMenu(kind);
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

    function onDocumentMouseDown(event: MouseEvent): void {
        if (!createMenu && !kindMenu) {
            return;
        }
        const target = event.target as Element | null;
        const inCreateMenu = target && typeof target.closest === "function" && target.closest(".uml-create-menu") !== null;
        const inKindMenu = target && typeof target.closest === "function" && target.closest(".uml-kind-menu") !== null;
        // A press outside a floating menu closes it; the press itself still reaches the canvas / page.
        if (createMenu && !inCreateMenu) {
            closeCreateMenu();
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
        if (event.key === "F2") {
            const target = event.target as HTMLElement | null;
            const tag = target && target.tagName ? target.tagName.toUpperCase() : "";
            const inField = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable === true;
            const sel = selection;
            if (!inField && !confirmState && !exportState && !helpOpen && !createMenu && !projectMenuOpen && sel) {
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
            if (confirmState || exportState || helpOpen || createMenu || projectMenuOpen || canvasDragging) {
                return;
            }
            if (requestDeleteSelected()) {
                event.preventDefault();
            }
            return;
        }
        if (event.key === "Escape") {
            // v1.6 §12.2: Esc order — cancel drag → dialogs → create menu → project menu → exit system
            // fullscreen → exit canvas fullscreen. ClassPreview's own window handler cancels the drag.
            if (canvasDragging) {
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
        if (confirmState || exportState || helpOpen || createMenu || projectMenuOpen || isEmptyModel) {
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
    }

    function onModelName(value: string): void {
        store.update((m) => {
            m.name = value;
        });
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
        zoom = 1;
        // v1.9 §19.4: tree collapse is pure view state — switching / creating / copying / deleting a
        // project shows every package expanded again.
        collapsedTree = [];
        closeCreateMenu();
        closeKindMenu();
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
        collapsedTree = [];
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
        discardInlineEdits();
        closeKindMenu();
        collapsedTree = [];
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
    function afterEdit(mutate: (m: Model) => void, active: EditActive = null, opts: { toast?: boolean } = {}): EditOutcome {
        const outcome: EditOutcome = { moved: [], toast: "", suffix: "" };
        store.update((m) => {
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
        });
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

    /** Package move/resize release: persist the geometry override (move passes {x,y}; resize passes all four) + yielded overrides. */
    function onCommitPackageLayout(id: string, patch: PackageLayoutOverride, avoid?: AvoidCommit): void {
        store.update((m) => {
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

    /** Note label drag release: persist layout.notes[id] = {x, y} (world coordinates) + toast. */
    function onCommitNoteLayout(id: string, position: { x: number; y: number }): void {
        store.update((m) => {
            setNoteLayoutOverride(m, id, position);
        });
        showToast(t("toastNoteMoved"), 2800);
    }

    /** v1.7 §14.2 / §14.3: route drag / waypoint drag release → persist layout.relations[id] (rounded / clamped in operations) + toast. */
    function onCommitRelationRoute(id: string, points: RoutePoint[]): void {
        lastEdgeDown = { t: 0, x: 0, y: 0, id: "" };
        store.update((m) => {
            setRelationRouteOverride(m, id, points);
        });
        showToast(t("toastRelationRouted"), 2800);
    }

    /** v1.7 §14.3: double-click waypoint delete → persist remaining waypoints, or clear the route when none remain. */
    function onDeleteRelationRoutePoint(id: string, remaining: RoutePoint[]): void {
        if (remaining.length === 0) {
            store.update((m) => {
                clearRelationRouteOverride(m, id);
            });
            showToast(t("toastRelationRouteReset"));
        } else {
            store.update((m) => {
                setRelationRouteOverride(m, id, remaining);
            });
            showToast(t("toastRoutePointDeleted"));
        }
        selection = { type: "relation", id };
    }

    function requestResetLayout(): void {
        if (!hasManualLayout) {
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
        if (!issue.ownerId) {
            return;
        }
        if (issue.ownerKind === "package") {
            selection = { type: "package", id: issue.ownerId };
        } else if (issue.ownerKind === "classifier") {
            selection = { type: "classifier", id: issue.ownerId };
        } else if (issue.ownerKind === "relation") {
            selection = { type: "relation", id: issue.ownerId };
        } else if (issue.ownerKind === "note") {
            selection = { type: "note", id: issue.ownerId };
        }
    }

    function handleExportClick(): void {
        closeKindMenu();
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
        document.addEventListener("mousedown", onDocumentMouseDown);
        // v1.6 §12.7: keep the ⛶ 系统全屏 button state in sync with the browser's fullscreen state.
        document.addEventListener("fullscreenchange", syncSystemFs);
        document.addEventListener("webkitfullscreenchange", syncSystemFs);
        return () => {
            unsubscribe();
            scrollEl?.removeEventListener("wheel", onCanvasWheel);
            scrollEl?.removeEventListener("pointerdown", onCanvasPointerDownCapture, true);
            document.removeEventListener("mousedown", onDocumentMouseDown);
            document.removeEventListener("fullscreenchange", syncSystemFs);
            document.removeEventListener("webkitfullscreenchange", syncSystemFs);
            // v1.8 §17.9 (0.5.0 F7): a pending load-avoidance toast is only cancelled here — never
            // consumed — so the instance that replaces this one (tab restore at boot) shows it.
            if (loadAvoidTimer !== null) {
                clearTimeout(loadAvoidTimer);
                loadAvoidTimer = null;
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
            />
            <span class="uml-save" data-testid="save-status" data-state={saveState} title={storeState.error || ""}>
                {saveText}
                {#if storeState.error}
                    <button class="uml-btn sm" type="button" data-testid="save-retry" onclick={() => void store.flush()}>{t("retry")}</button>
                {/if}
            </span>
        </div>
        <div class="uml-top-actions">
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
            collapsed={collapsedTree}
            onSelect={setSelection}
            onToggle={toggleTreeKey}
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
                        <div class="uml-canvas-wrap">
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
                                onDraggingChange={(value) => (canvasDragging = value)}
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
                        </div>
                    {/if}
                </div>
            </div>
            <div class="uml-toast" class:show={toastMsg !== ""} role="status" aria-live="polite" data-testid="toast">{toastMsg}</div>
        </section>

        <aside id="uml-form" class="uml-pane uml-form-pane" aria-label={t("formAria")}>
            {#if selectedPackage}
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
                {createMenu.pkgId !== null ? tf("createMenuInPkg", { pkg: pkgDisplayName(createMenu.pkgId) }) : t("createMenuTop")}
            </div>
            <button class="uml-create-item" type="button" role="menuitem" data-create="class" onclick={() => createFromMenu("class")}>
                <span class="uml-create-ico class" aria-hidden="true">C</span><span>{t("createMenuClass")}</span>
            </button>
            <button class="uml-create-item" type="button" role="menuitem" data-create="interface" onclick={() => createFromMenu("interface")}>
                <span class="uml-create-ico interface" aria-hidden="true">I</span><span>{t("createMenuInterface")}</span>
            </button>
            <button class="uml-create-item" type="button" role="menuitem" data-create="pkg" onclick={() => createFromMenu("pkg")}>
                <span class="uml-create-ico pkg" aria-hidden="true">P</span><span>{t("createMenuPackage")}</span>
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
                    title={option.duplicate ? tf("edgeKindDuplicateTitle", { kind: relShort(option.kind) }) : undefined}
                    data-kind={option.kind}
                    onclick={() => onKindItemClick(option)}
                >
                    <span class="uml-kind-glyph" aria-hidden="true">{@html kindGlyphSvg(option.kind)}</span>
                    <span class="uml-kind-name">{relShort(option.kind)}</span>
                    {#if option.current}<span class="uml-kind-chk" aria-hidden="true">✓</span>{/if}
                    {#if option.duplicate}<span class="uml-kind-note">{t("edgeKindDuplicateNote")}</span>{/if}
                </button>
            {/each}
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

<svelte:window onkeydown={onWindowKeydown} />
