<script lang="ts">
    import { onDestroy, onMount, tick } from "svelte";
    import { currentExportLang, isEnglish, t, tf } from "@/i18n";
    import {
        CLASS_GEOM,
        NOTE_GEOM,
        UML_COLORS,
        computeClassLayout,
        fitText,
        isDashedRelation,
        nodeMetrics,
        type Box,
        type EdgeGeometry,
        type FrozenLayoutFrame,
        type FrozenRootSnapshot,
        type NodeLayoutOverride,
        type NodeMetrics
    } from "@/model/drawio/classLayout";
    import { estTextWidth } from "@/model/drawio/textMetrics";
    import { umlLabels } from "@/model/drawio/umlLabels";
    import { innermostPackageAt } from "@/model/drawio/placement";
    import { legalizeModel, type LegalizeOptions, type LegalizeResult } from "@/model/drawio/avoidance";
    import type { ClassLayoutOptions } from "@/model/drawio/classLayout";
    import {
        applyPackageResizeOverrides,
        freezePackageDrag,
        freezePackageResize,
        packageResizeMinSize,
        type PackageDragPins,
        type PackageResizeSnapshot
    } from "@/model/drawio/packageDrag";
    import {
        applyClassGroupMove,
        snapshotClassGroupMove,
        type ClassGroupStart
    } from "@/model/drawio/groupMove";
    import { moveRoutePoint, nearestRouteSegment, translateRouteSegment } from "@/model/drawio/routeEdit";
    import { LAYOUT_COORD_MAX, LAYOUT_COORD_MIN } from "@/model/uml/normalize";
    import {
        classMultiItemOf,
        sameSelectionItem,
        toggleMultiSelection,
        type ClassMultiItem
    } from "@/model/uml/multiSelection";
    import { findClassifier, findPackage, type Selection } from "@/model/uml/operations";
    import { memberFontStyle, type ParsedMember } from "@/model/uml/parseMember";
    import type { Classifier, ClassifierLayoutOverride, Model, ModelLayout, PackageLayoutOverride, RelationKind, RoutePoint } from "@/model/uml/types";
    import { duplicateRelationMessage, findDuplicateRelation, relationEndpointError } from "@/model/uml/validate";
    import { classifierChipName, packageTreeName } from "./display";
    import { appendAvoidSuffix, avoidSuffixText, type AvoidCommit } from "./avoid";
    import { localizeReason } from "./reasonI18n";
    import { clientToViewPoint } from "./zoom";
    import { applyMarquee, classMarqueeItems, normalizeRect } from "@/model/uml/marquee";

    let {
        model,
        selection,
        interactive,
        onSelect,
        onLink,
        onDropClassifier,
        onCommitClassifierLayout,
        onCommitPackageLayout,
        onCommitNoteLayout,
        onCommitRelationRoute,
        onDeleteRelationRoutePoint,
        onToast,
        onDraggingChange,
        zoom = 1,
        multiSelection = null,
        onMultiChange,
        onMultiClear,
        onOpenQuickCreateMenu,
        onGroupMoveCommit,
        onMarqueeChange,
        onMarqueeClear,
        onMarqueeStart
    }: {
        model: Model;
        selection: Selection | null;
        interactive: boolean;
        onSelect: (selection: Selection | null) => void;
        onLink: (fromId: string, toId: string) => void;
        /** Node body drop (v1.3): effective package ownership + manual position (relative to the target package frame, or world coords when unassigned); v1.8 §17: extra overrides yielded by overlap avoidance. */
        onDropClassifier: (id: string, packageId: string | null, position: ClassifierLayoutOverride, avoid?: AvoidCommit) => void;
        /** Node resize release (v0.2.0 §10.10): position + size override {x, y, w, h}; v1.8 §17.6: extra overrides yielded by push avoidance. */
        onCommitClassifierLayout: (id: string, patch: ClassifierLayoutOverride, avoid?: AvoidCommit) => void;
        onCommitPackageLayout: (id: string, patch: PackageLayoutOverride, avoid?: AvoidCommit, pins?: PackageDragPins, notePins?: Record<string, { x: number; y: number }>) => void;
        /** v1.5 §11.4: note label drag release → manual world position {x, y} (clamped ±100000). */
        onCommitNoteLayout: (id: string, position: { x: number; y: number }) => void;
        /** v1.7 §14.2 / §14.3: route drag or waypoint handle drag release → raw world waypoints (rounded / clamped on commit). */
        onCommitRelationRoute: (id: string, points: RoutePoint[]) => void;
        /** v1.7 §14.3: double-click waypoint delete → remaining waypoints ([] = clear the route, back to automatic). */
        onDeleteRelationRoutePoint: (id: string, remaining: RoutePoint[]) => void;
        onToast: (message: string) => void;
        /** v1.6 §12.2: lets the panel give a drag-cancel Escape priority over exiting canvas fullscreen. */
        onDraggingChange?: (dragging: boolean) => void;
        /** Pure view zoom factor (1 = 100%); never persisted or exported. */
        zoom?: number;
        /** 0.10.0 §23.2.1: active class-diagram multi-selection (ordered, ≥ 2 entries, synced with the primary selection). */
        multiSelection?: ClassMultiItem[] | null;
        /** 0.10.0 §23.2.2: Shift+click toggle result (primary selection + multi set) written to the panel state. */
        onMultiChange?: (next: { selection: ClassMultiItem | null; multi: ClassMultiItem[] | null }) => void;
        /** 0.10.0 §23.2.2: a plain press on an unselected element collapses (clears) the multi set. */
        onMultiClear?: () => void;
        /** 0.10.0 §23.3.1: link drag released on blank canvas → open the quick-create menu at the release point. */
        onOpenQuickCreateMenu?: (menu: { sourceId: string; clientX: number; clientY: number; vx: number; vy: number }) => void;
        /** 0.10.0 §23.2.3–§23.2.5: group drag release → commit the whole group at the delta (panel does store.update + toast). */
        onGroupMoveCommit?: (items: ClassMultiItem[], delta: { dx: number; dy: number }) => void;
        /** 0.15.0 §28.6: marquee release result (primary selection + multi set) written to the panel state. */
        onMarqueeChange?: (next: { selection: ClassMultiItem | null; multi: ClassMultiItem[] | null }) => void;
        /** 0.15.0 §28.6: a < 5px blank release clears the selection + multi set. */
        onMarqueeClear?: () => void;
        /** 0.15.0 §28.6 (AC-544): a marquee activated (≥ 5px) → the panel clears the blank double-click timer. */
        onMarqueeStart?: () => void;
    } = $props();

    const english = isEnglish();
    let svgEl: SVGSVGElement | undefined = $state();

    interface LinkDragState {
        kind: "link";
        sourceId: string;
        x0: number;
        y0: number;
        active: boolean;
        gx: number;
        gy: number;
        hoverId: string | null;
        hoverOk: boolean;
    }
    interface NodeMoveDragState {
        kind: "node-move";
        sourceId: string;
        x0: number;
        y0: number;
        active: boolean;
        /** Drag-start node box in page coordinates. */
        startBox: { x: number; y: number; w: number; h: number } | null;
        /** Drag-start node top-left in world coordinates (page − shift). */
        startWorld: { x: number; y: number } | null;
        targetPkgId: string | null;
        /** Transient override for the drag preview: effective packageId + position (relative to target frame, or world when null). */
        pending: NodeLayoutOverride | null;
        /** Full-scene frozen frame captured when the drag becomes active (v1.3 §2.9 / §5.7). */
        frozen: FrozenLayoutFrame | null;
    }
    interface PendingGeometry {
        x: number;
        y: number;
        w: number;
        h: number;
    }
    interface PkgMoveDragState {
        kind: "pkg-move";
        pkgId: string;
        x0: number;
        y0: number;
        active: boolean;
        startOv: PendingGeometry;
        parentId: string | null;
        pending: PendingGeometry | null;
        /** v1.11 §2.5 (task #102): drag-start freeze frame (root + nested) … */
        frozen: FrozenLayoutFrame | null;
        /** … and the manual overrides that pin every other automatic shape at its drag-start position on release. */
        pins: PackageDragPins | null;
    }
    interface PkgResizeDragState {
        kind: "pkg-resize";
        pkgId: string;
        dir: string;
        x0: number;
        y0: number;
        active: boolean;
        startOv: PendingGeometry;
        parentId: string | null;
        minW: number;
        minH: number;
        pending: PendingGeometry | null;
        frozen: FrozenLayoutFrame | null;
        pins: PackageDragPins | null;
        /** 0.11.0 §24.3: drag-start inner members + automatic notes (screen-fixed resize). */
        resize: PackageResizeSnapshot | null;
        /** 0.11.0 AC-397 fix: normalized page shift of the LIVE preview (updated per pointermove). */
        previewShift: { x: number; y: number } | null;
    }
    /** v0.2.0 §10.10: class / interface frame resize via the 8 handles. */
    interface NodeResizeDragState {
        kind: "node-resize";
        nodeId: string;
        dir: string;
        x0: number;
        y0: number;
        active: boolean;
        /** Effective package ownership at drag start (null = root-level world coordinates). */
        packageId: string | null;
        /** Drag-start override {x, y, w, h} (relative to the package frame, or world coordinates when packageId is null). */
        startOv: PendingGeometry;
        /** Natural content size = minimum width / height. */
        natural: { w: number; h: number };
        pending: PendingGeometry | null;
    }
    /** v1.5 §11.4: dragging a note label (world coordinates; other notes stay at their drag-start snapshot). */
    interface NoteMoveDragState {
        kind: "note-move";
        noteId: string;
        x0: number;
        y0: number;
        active: boolean;
        /** Drag-start note top-left in world coordinates (page − shift). */
        startWorld: { x: number; y: number } | null;
        pending: { x: number; y: number } | null;
        /** Minimal frozen frame: drag-start shift and page size (page never shrinks during the drag). */
        frozen: FrozenLayoutFrame | null;
        /** Drag-start world boxes of every note — non-dragged notes keep these boxes during the drag. */
        frozenNotes: Record<string, Box> | null;
    }
    /** v1.7 §14.2: dragging a relation line = translating the grabbed segment (world coordinates). */
    interface RouteMoveDragState {
        kind: "route-move";
        relationId: string;
        x0: number;
        y0: number;
        active: boolean;
        /** Drag-start polyline in world coordinates [S, ...W, E]. */
        startCurve: RoutePoint[] | null;
        /** Closest segment index at pointerdown (0 .. curve.length − 2). */
        segment: number;
        /** Raw (unrounded) world waypoints during the drag. */
        pending: RoutePoint[] | null;
        /** Minimal frozen frame: drag-start shift and page size (page never shrinks during the drag). */
        frozen: FrozenLayoutFrame | null;
    }
    /** v1.7 §14.3: dragging one route point handle (world coordinates). */
    interface RoutePointDragState {
        kind: "route-point-move";
        relationId: string;
        index: number;
        x0: number;
        y0: number;
        active: boolean;
        /** Drag-start world waypoints. */
        startWaypoints: RoutePoint[] | null;
        pending: RoutePoint[] | null;
        frozen: FrozenLayoutFrame | null;
    }
    /**
     * 0.10.0 §23.2.3–§23.2.5: group move (selection ≥ 2, press on any selected item). The preview
     * replays `applyClassGroupMove` on a clone of the model at the pointer delta (pins keep every
     * outside automatic shape at its drag-start spot); the release calls `onGroupMoveCommit`.
     */
    interface GroupMoveDragState {
        kind: "group-move";
        pressType: "package" | "classifier" | "note";
        pressId: string;
        x0: number;
        y0: number;
        active: boolean;
        items: ClassMultiItem[];
        start: ClassGroupStart;
        /** Raw world delta (pointer delta ÷ zoom). */
        dx: number;
        dy: number;
        /** Shift + press on an already-selected item: release < 5px toggles that item out (§23.2.2 A5). */
        toggleOut: ClassMultiItem | null;
        /** Plain (non-Shift) press on a selected item: release < 5px collapses to a plain single selection. */
        collapseOnClick: boolean;
    }
    /**
     * 0.15.0 §28.6 (AC-538–544): blank-canvas marquee selection. A press on blank canvas only goes
     * pending (`active: false`); the selection is NOT cleared on pointerdown — a release < 5px clears
     * it, a move ≥ 5 client px activates the dashed rect (SVG view coordinates) and gates Delete / F2 /
     * undo-redo through `onDraggingChange`. The release writes the multi-selection state via
     * `applyMarquee` (additive = Shift held at press). The model / undo stack are never touched.
     */
    interface MarqueeDragState {
        kind: "marquee";
        x0: number;
        y0: number;
        active: boolean;
        additive: boolean;
        /** Pointer position in view coordinates (the rect is normalised from x0 / y0 → x / y). */
        x: number;
        y: number;
    }
    type DragState =
        | LinkDragState
        | NodeMoveDragState
        | NoteMoveDragState
        | PkgMoveDragState
        | PkgResizeDragState
        | NodeResizeDragState
        | RouteMoveDragState
        | RoutePointDragState
        | GroupMoveDragState
        | MarqueeDragState;
    let drag = $state<DragState | null>(null);

    // ---- v1.6 §13 (0.4.0 F2): ＋ handle hover grace + hit enhancement (screen px; ÷ zoom in world units) ----
    const LNK = { SHOW_MS: 90, HIDE_MS: 400, VIS_R: 8.5, HIT_R: 12 } as const;
    /** Node id whose ＋ handle is currently shown (`.lnk-visible`); driven by JS pointer geometry. */
    let lnkVisibleId = $state<string | null>(null);
    let lnkShowTimer: ReturnType<typeof setTimeout> | null = null;
    let lnkHideTimer: ReturnType<typeof setTimeout> | null = null;
    let lnkTargetId: string | null = null;
    let lnkPendingShowId: string | null = null;
    let lnkPinnedId: string | null = null;
    let lnkLastPt: { x: number; y: number } | null = null;

    /** Drag previews feed transient overrides (and a frozen frame) to the shared layout engine. */
    const layout = $derived.by(() => {
        const lang = currentExportLang();
        if (drag && drag.active) {
            if (drag.kind === "group-move") {
                // 0.10.0 §23.2.3: live 1:1 group preview — replay the kernel on a clone at the pointer delta
                // (pins keep every outside automatic shape at its drag-start spot; no real-time yield).
                const work: Model = JSON.parse(JSON.stringify(model)) as Model;
                applyClassGroupMove(work, drag.start, drag.items, { dx: drag.dx, dy: drag.dy });
                return computeClassLayout(work, lang);
            }
            if (drag.kind === "pkg-resize" && drag.pending) {
                // 0.11.0 §24.3 (AC-397 / AC-398): the preview keeps every inner member and every
                // automatic note pixel-identical — direct classifiers ride the transient node
                // overrides, direct child packages + notes join the transient override maps.
                const previewPins = drag.resize ? applyPackageResizeOverrides(drag.resize, drag.pending) : null;
                const nodeOv: Record<string, NonNullable<ClassLayoutOptions["nodeOverrides"]>[string]> = { ...(drag.frozen?.nodeOverrides ?? {}) };
                if (previewPins) {
                    for (const [cid, ov] of Object.entries(previewPins.classifiers)) {
                        nodeOv[cid] = {
                            packageId: drag.pkgId,
                            x: ov.x,
                            y: ov.y,
                            ...(ov.w !== undefined ? { w: ov.w } : {}),
                            ...(ov.h !== undefined ? { h: ov.h } : {})
                        };
                    }
                }
                return computeClassLayout(model, lang, {
                    overrides: { [drag.pkgId]: drag.pending, ...(previewPins?.packages ?? {}) },
                    frozen: drag.frozen ?? undefined,
                    nodeOverrides: nodeOv,
                    ...(previewPins && Object.keys(previewPins.notes).length > 0 ? { noteOverrides: previewPins.notes } : {})
                });
            }
            if (drag.kind === "pkg-move" && drag.pending) {
                // v1.11 §2.5 (task #102): the frozen frame also pins the ancestors' automatic own nodes
                // (frozen.nodeOverrides) so a widening parent does not re-centre its column mid-drag.
                return computeClassLayout(model, lang, {
                    overrides: { [drag.pkgId]: drag.pending },
                    frozen: drag.frozen ?? undefined,
                    nodeOverrides: drag.frozen?.nodeOverrides
                });
            }
            if (drag.kind === "node-move" && drag.pending) {
                return computeClassLayout(model, lang, {
                    frozen: drag.frozen ?? undefined,
                    nodeOverrides: { [drag.sourceId]: drag.pending }
                });
            }
            if (drag.kind === "note-move" && drag.pending) {
                // v1.5 §11.4: the dragged note follows the pointer; every other note keeps its drag-start
                // snapshot box and the page keeps the drag-start shift / minimum size.
                return computeClassLayout(model, lang, {
                    frozen: drag.frozen ?? undefined,
                    noteOverrides: { [drag.noteId]: drag.pending },
                    frozenNotes: drag.frozenNotes ?? undefined
                });
            }
            if (drag.kind === "node-resize" && drag.pending) {
                // No frozen frame: the resized node is a transient manual node with w / h; the package
                // natural size (and its ancestors) expand live to enclose it (v0.2.0 §10.10 / §10.7).
                return computeClassLayout(model, lang, {
                    nodeOverrides: {
                        [drag.nodeId]: {
                            packageId: drag.packageId,
                            x: drag.pending.x,
                            y: drag.pending.y,
                            w: drag.pending.w,
                            h: drag.pending.h
                        }
                    }
                });
            }
            if ((drag.kind === "route-move" || drag.kind === "route-point-move") && drag.pending) {
                // v1.7 §14.7: the dragged segment / waypoint follows the pointer 1:1 in world coordinates;
                // the minimal frozen frame keeps the shift and the page minimum fixed during the drag.
                return computeClassLayout(model, lang, {
                    frozen: drag.frozen ?? undefined,
                    routeOverrides: { [drag.relationId]: drag.pending }
                });
            }
        }
        return computeClassLayout(model, lang);
    });

    function f1(n: number): string {
        return (Math.round(n * 10) / 10).toString();
    }

    function f2(n: number): string {
        return (Math.round(n * 100) / 100).toString();
    }

    function clientToView(clientX: number, clientY: number): { x: number; y: number } {
        if (!svgEl) {
            return { x: 0, y: 0 };
        }
        return clientToViewPoint(svgEl.getBoundingClientRect(), zoom, layout.width, clientX, clientY);
    }

    function nodeCenter(id: string): { x: number; y: number } {
        const box = layout.boxes[id];
        return box ? { x: box.x + box.w / 2, y: box.y + box.h / 2 } : { x: 0, y: 0 };
    }

    function checkLink(fromId: string, toId: string): { ok: boolean; reason?: string } {
        const from = findClassifier(model, fromId);
        const to = findClassifier(model, toId);
        if (!from || !to) {
            return { ok: false, reason: localizeReason("起点或终点不存在", english) };
        }
        if (fromId === toId) {
            return { ok: false, reason: localizeReason("不能连到自身", english) };
        }
        const endpointError = relationEndpointError("ASSOCIATION", from.kind, to.kind);
        if (endpointError !== null) {
            return { ok: false, reason: localizeReason(endpointError, english) };
        }
        if (findDuplicateRelation(model, "ASSOCIATION", fromId, toId)) {
            return { ok: false, reason: localizeReason(duplicateRelationMessage(model, "ASSOCIATION", fromId, toId), english) };
        }
        return { ok: true };
    }

    function nodeUnderPoint(clientX: number, clientY: number): string | null {
        const under = typeof document.elementFromPoint === "function" ? document.elementFromPoint(clientX, clientY) : null;
        const hit = under && typeof under.closest === "function" ? under.closest("[data-node]") : null;
        return hit ? hit.getAttribute("data-node") : null;
    }

    // ---- v1.6 §13.2 (0.4.0 F2): ＋ handle visibility by JS pointer geometry ----

    function lnkClearShowTimer(): void {
        if (lnkShowTimer !== null) {
            clearTimeout(lnkShowTimer);
            lnkShowTimer = null;
        }
        lnkPendingShowId = null;
    }

    function lnkClearHideTimer(): void {
        if (lnkHideTimer !== null) {
            clearTimeout(lnkHideTimer);
            lnkHideTimer = null;
        }
    }

    /**
     * Pointer candidate under a client point: node box ∪ ＋ hit circle (screen radius HIT_R).
     * The note label / dashed-note hit area wins over the node underneath (§11.2 notes stay topmost).
     */
    function lnkNodeAtClient(clientX: number, clientY: number): string | null {
        if (!svgEl) {
            return null;
        }
        const top = typeof document.elementFromPoint === "function" ? document.elementFromPoint(clientX, clientY) : null;
        if (top && typeof top.closest === "function" && top.closest("[data-note], [data-note-link]")) {
            return null;
        }
        const rect = svgEl.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) {
            return null;
        }
        const view = clientToView(clientX, clientY);
        const z = zoom > 0 ? zoom : 1;
        const hitR = (LNK.HIT_R + 0.5) / z;
        let best: string | null = null;
        let bestD = Infinity;
        for (const classifier of model.classifiers) {
            const b = layout.boxes[classifier.id];
            const m = layout.metrics[classifier.id];
            if (!b || !m) {
                continue;
            }
            const d = Math.hypot(view.x - (b.x + b.w), view.y - (b.y + m.headerH / 2));
            if (d <= hitR && d < bestD) {
                best = classifier.id;
                bestD = d;
            }
        }
        if (best !== null) {
            return best;
        }
        for (let i = model.classifiers.length - 1; i >= 0; i -= 1) {
            const b = layout.boxes[model.classifiers[i].id];
            if (!b) {
                continue;
            }
            if (view.x >= b.x && view.x <= b.x + b.w && view.y >= b.y && view.y <= b.y + b.h) {
                return model.classifiers[i].id;
            }
        }
        return null;
    }

    /**
     * Hover-intent state machine (§13.2): 90ms in the judgement set shows only that node's handle; leaving
     * keeps it for 400ms, a return within the grace cancels the hide without restarting the show timer.
     */
    function lnkEvaluate(pt: { x: number; y: number } | null): void {
        lnkLastPt = pt;
        if (drag && drag.kind === "link") {
            return; // the drag source is pinned while linking
        }
        if (lnkPinnedId !== null) {
            return;
        }
        const id = pt ? lnkNodeAtClient(pt.x, pt.y) : null;
        if (id !== null) {
            lnkTargetId = id;
            lnkClearHideTimer();
            if (lnkVisibleId === id) {
                lnkClearShowTimer();
                return;
            }
            if (lnkVisibleId !== null && lnkVisibleId !== id) {
                lnkVisibleId = null; // A → B: A hides at once, B follows after the intent delay
            }
            if (lnkShowTimer !== null && lnkPendingShowId === id) {
                return;
            }
            lnkClearShowTimer();
            lnkPendingShowId = id;
            lnkShowTimer = setTimeout(() => {
                lnkShowTimer = null;
                lnkPendingShowId = null;
                if (lnkTargetId === id && lnkPinnedId === null && !(drag && drag.kind === "link")) {
                    lnkVisibleId = id;
                }
            }, LNK.SHOW_MS);
            return;
        }
        lnkTargetId = null;
        lnkClearShowTimer();
        if (lnkVisibleId !== null && lnkHideTimer === null) {
            lnkHideTimer = setTimeout(() => {
                lnkHideTimer = null;
                if (lnkTargetId === null && lnkPinnedId === null && !(drag && drag.kind === "link")) {
                    lnkVisibleId = null;
                }
            }, LNK.HIDE_MS);
        }
    }

    /** Pins the source node's handle while a link drag is in flight (.lnk-visible + .lnk-source). */
    function lnkPin(id: string): void {
        lnkClearShowTimer();
        lnkClearHideTimer();
        lnkPinnedId = id;
        lnkTargetId = id;
        lnkVisibleId = id;
    }

    /** Releases the drag pin and re-evaluates at the release point (null → 400ms grace, then hide). */
    function lnkRelease(pt: { x: number; y: number } | null): void {
        lnkPinnedId = null;
        lnkEvaluate(pt);
    }

    function onLnkPointerMove(event: PointerEvent): void {
        if (event.pointerType === "touch") {
            return; // touch keeps the selected-node fallback (@media (hover: none))
        }
        lnkEvaluate({ x: event.clientX, y: event.clientY });
    }

    function onLnkLeave(): void {
        lnkEvaluate(null);
    }

    function onCanvasScroll(): void {
        if (lnkLastPt) {
            lnkEvaluate(lnkLastPt);
        }
    }

    /** 0.15.0 §28.6 (AC-544): a window blur cancels an in-flight marquee without writing anything. */
    function onWindowBlur(): void {
        onLnkLeave();
        if (drag && drag.kind === "marquee") {
            onDragCancel();
        }
    }

    onMount(() => {
        document.addEventListener("pointermove", onLnkPointerMove, { passive: true });
        document.documentElement.addEventListener("pointerleave", onLnkLeave);
        window.addEventListener("blur", onWindowBlur);
        const scroller = svgEl?.closest(".uml-canvas-scroll");
        scroller?.addEventListener("scroll", onCanvasScroll, { passive: true });
        return () => {
            document.removeEventListener("pointermove", onLnkPointerMove);
            document.documentElement.removeEventListener("pointerleave", onLnkLeave);
            window.removeEventListener("blur", onWindowBlur);
            scroller?.removeEventListener("scroll", onCanvasScroll);
        };
    });

    // ---- Drag-to-move-a-node-into/out-of-a-package helpers (spec v1.2 §2.5) ----

    function classifierOf(id: string): Classifier | undefined {
        return model.classifiers.find((item) => item.id === id);
    }

    function pkgDisplayName(pid: string): string {
        const pkg = findPackage(model, pid);
        return pkg ? packageTreeName(pkg) : t("unnamedPackage");
    }

    /**
     * Geometric hit test against a fixed set of package frames (v0.2.0 §10.6): during a drag the
     * target package is resolved from the drag-start snapshot, never from the live expanded frame.
     */
    function pkgAtPointInBoxes(boxes: Record<string, { x: number; y: number; w: number; h: number }>, pt: { x: number; y: number }): string | null {
        return innermostPackageAt(model, boxes, pt);
    }

    type MoveChipKind = "in" | "inside" | "out" | "free";

    function moveChip(targetPkgId: string | null, currentPkgId: string | null): { text: string; kind: MoveChipKind } {
        if (targetPkgId === currentPkgId) {
            if (currentPkgId !== null) {
                return { text: tf("moveChipInsidePkg", { pkg: pkgDisplayName(currentPkgId) }), kind: "inside" };
            }
            return { text: t("moveChipFreeOutside"), kind: "free" };
        }
        if (targetPkgId !== null) {
            return { text: tf("moveChipInto", { pkg: pkgDisplayName(targetPkgId) }), kind: "in" };
        }
        return { text: t("moveChipOut"), kind: "out" };
    }

    /** Drop-point chip anchored to the dragged node's live top-right corner (spec v1.3 §2.9). */
    function dragChip(state: NodeMoveDragState): { text: string; kind: MoveChipKind; x: number; y: number; w: number; h: number; bg: string } {
        const current = classifierOf(state.sourceId)?.packageId ?? null;
        const base = moveChip(state.targetPkgId, current);
        const w = Math.round(estTextWidth(base.text, 11.5)) + 18;
        const h = 22;
        const box = layout.boxes[state.sourceId];
        const bx = box?.x ?? 0;
        const by = box?.y ?? 0;
        const bw = box?.w ?? state.startBox?.w ?? 0;
        let cx = bx + bw + 10;
        let cy = by + 4;
        if (cx + w > layout.width - 4) {
            cx = Math.max(4, bx - w - 10);
        }
        cx = Math.max(4, cx);
        cy = Math.max(4, Math.min(cy, layout.height - h - 4));
        const bg = base.kind === "out" ? "#b45309" : base.kind === "free" ? "#475569" : "#2563eb";
        return { ...base, x: cx, y: cy, w, h, bg };
    }

    function isDropTarget(pid: string): boolean {
        if (!drag || drag.kind !== "node-move" || !drag.active) {
            return false;
        }
        const current = classifierOf(drag.sourceId)?.packageId ?? null;
        return drag.targetPkgId === pid && pid !== current;
    }

    // ---- Package geometry drag helpers (move / resize, spec v1.2 §2.5 / §5.1) ----

    function packageStartGeometry(pkgId: string): { startOv: PendingGeometry; parentId: string | null } | null {
        const box = layout.pkgBoxes[pkgId];
        const pkg = findPackage(model, pkgId);
        if (!box || !pkg) {
            return null;
        }
        const parentBox = pkg.parentId ? layout.pkgBoxes[pkg.parentId] : null;
        const sh = layout.shift;
        const x = parentBox ? Math.round(box.x - parentBox.x) : Math.round(box.x - sh.x);
        const y = parentBox ? Math.round(box.y - parentBox.y) : Math.round(box.y - sh.y);
        return {
            startOv: { x, y, w: box.w, h: box.h },
            parentId: pkg.parentId
        };
    }

    /**
     * v1.11 §2.5 (task #102): drag-start freeze frame + release pins for a package move / resize —
     * root and nested (see `freezePackageDrag` in the model layer for the snapshot rules).
     */
    function makePackageFreeze(pkgId: string): { frozen: FrozenLayoutFrame | null; pins: PackageDragPins | null } {
        const freeze = freezePackageDrag(model, layout, pkgId);
        return { frozen: freeze?.frozen ?? null, pins: freeze?.pins ?? null };
    }

    /**
     * Drag-start full-scene frozen frame for a node drag (spec v1.3 §2.9 / §5.7): every package frame
     * (root + nested) and every other node keep their drag-start world boxes; only the dragged node moves.
     */
    function makeNodeFrozenFrame(sourceId: string): FrozenLayoutFrame {
        const sh = layout.shift;
        const roots: Record<string, FrozenRootSnapshot> = {};
        const packages: NonNullable<FrozenLayoutFrame["packages"]> = {};
        for (const p of model.packages) {
            const b = layout.pkgBoxes[p.id];
            if (!b) {
                continue;
            }
            const snap = { x: b.x - sh.x, y: b.y - sh.y, w: b.w, h: b.h };
            packages[p.id] = snap;
            if (p.parentId === null) {
                roots[p.id] = snap;
            }
        }
        const nodes: Record<string, Box> = {};
        for (const c of model.classifiers) {
            if (c.id === sourceId) {
                continue;
            }
            const b = layout.boxes[c.id];
            if (b) {
                nodes[c.id] = { x: b.x - sh.x, y: b.y - sh.y, w: b.w, h: b.h };
            }
        }
        return {
            roots,
            boxes: {},
            packages,
            nodes,
            shift: { x: sh.x, y: sh.y },
            minWidth: layout.width,
            minHeight: layout.height
        };
    }

    /** Transient drop target + override for the pointer position, computed against the frozen snapshot. */
    function computeNodePending(state: NodeMoveDragState, clientX: number, clientY: number): NodeLayoutOverride | null {
        if (!state.startBox || !state.startWorld || !state.frozen) {
            return null;
        }
        const scale = zoom > 0 ? zoom : 1;
        const topLeftWorld = {
            x: state.startWorld.x + (clientX - state.x0) / scale,
            y: state.startWorld.y + (clientY - state.y0) / scale
        };
        const view = clientToView(clientX, clientY);
        // v0.2.0 §10.6: hit-test against the drag-start package snapshot (world coordinates) so the
        // target never drifts while the package expands to follow the pointer.
        const target = pkgAtPointInBoxes(state.frozen.packages ?? {}, { x: view.x - state.frozen.shift.x, y: view.y - state.frozen.shift.y });
        state.targetPkgId = target;
        const w = state.startBox.w;
        const h = state.startBox.h;
        if (target !== null) {
            const tb = state.frozen.packages?.[target];
            if (tb) {
                const padTop = CLASS_GEOM.PKG_TAB_H + CLASS_GEOM.PKG_PAD_TOP;
                // v0.2.0 §10.6 / AC-71: left / top keep the inner padding; right / bottom are no longer
                // clamped (the target package's right / bottom edge expands in real time in the layout).
                const relX = Math.max(CLASS_GEOM.PKG_PAD, Math.round(topLeftWorld.x - tb.x));
                const relY = Math.max(padTop, Math.round(topLeftWorld.y - tb.y));
                return { packageId: target, x: Math.min(100000, relX), y: Math.min(100000, relY) };
            }
        }
        const cl = (v: number): number => Math.max(-100000, Math.min(100000, Math.round(v)));
        return { packageId: null, x: cl(topLeftWorld.x), y: cl(topLeftWorld.y) };
    }

    /** Model as it will look after the drop; used only to compute the committed normalization shift for scroll compensation. */
    function modelWithNodeDrop(state: NodeMoveDragState, pending: NodeLayoutOverride): Model {
        const classifiers = model.classifiers.map((c) => (c.id === state.sourceId ? { ...c, packageId: pending.packageId } : c));
        const prevOv = model.layout?.classifiers?.[state.sourceId];
        // v0.2.0 §10.10: moving a node keeps its w / h size override.
        const moved: ClassifierLayoutOverride = { ...(prevOv ?? {}), x: pending.x, y: pending.y };
        const classifiersLayout = { ...(model.layout?.classifiers ?? {}), [state.sourceId]: moved };
        const nextLayout: ModelLayout = { ...(model.layout ?? {}), classifiers: classifiersLayout };
        return { ...model, classifiers, layout: nextLayout };
    }

    function computeMovePending(state: PkgMoveDragState, dx: number, dy: number): PendingGeometry {
        const o = state.startOv;
        const w = o.w;
        const h = o.h;
        if (state.parentId !== null) {
            // v0.2.0 §10.6 / AC-73: a dragged nested package keeps the parent's left / top padding
            // (16 / 34) but is no longer clamped at the parent's right / bottom edge — the parent
            // (and its ancestors) expand in real time to enclose it (+16).
            const minX = CLASS_GEOM.PKG_PAD;
            const minY = CLASS_GEOM.PKG_TAB_H + CLASS_GEOM.PKG_PAD_TOP;
            return {
                x: Math.min(100000, Math.max(minX, Math.round(o.x + dx))),
                y: Math.min(100000, Math.max(minY, Math.round(o.y + dy))),
                w,
                h
            };
        }
        const clamp = (v: number): number => Math.max(-100000, Math.min(100000, v));
        return { x: clamp(Math.round(o.x + dx)), y: clamp(Math.round(o.y + dy)), w, h };
    }

    function computeResizePending(state: PkgResizeDragState, dx: number, dy: number): PendingGeometry {
        const o = state.startOv;
        const minW = state.minW;
        const minH = state.minH;
        const nested = state.parentId !== null;
        const minX = nested ? CLASS_GEOM.PKG_PAD : -100000;
        const minY = nested ? CLASS_GEOM.PKG_TAB_H + CLASS_GEOM.PKG_PAD_TOP : -100000;
        let x = o.x;
        let y = o.y;
        let w = o.w;
        let h = o.h;
        // v0.2.0 §10.7 / AC-74: right / bottom growth is no longer capped by the parent's old frame —
        // the parent expands to child edge + 16 (ancestors follow). Root packages keep the 4000 cap.
        if (state.dir.includes("e")) {
            w = Math.max(minW, Math.min(4000, o.w + dx));
        }
        if (state.dir.includes("w")) {
            const rightEdge = o.x + o.w;
            let nx = Math.max(minX, Math.round(o.x + dx));
            let nw = rightEdge - nx;
            if (nw < minW) {
                nw = minW;
                nx = rightEdge - minW;
            }
            x = nx;
            w = nw;
        }
        if (state.dir.includes("s")) {
            h = Math.max(minH, Math.min(4000, o.h + dy));
        }
        if (state.dir.includes("n")) {
            const bottomEdge = o.y + o.h;
            let ny = Math.max(minY, Math.round(o.y + dy));
            let nh = bottomEdge - ny;
            if (nh < minH) {
                nh = minH;
                ny = bottomEdge - minH;
            }
            y = ny;
            h = nh;
        }
        return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
    }

    /**
     * v0.2.0 §10.10: class / interface frame resize. e / s / se / ne / sw grow or shrink width / height
     * (minimum = natural content size); w / n move the left / top edge while the right / bottom edge
     * stays fixed. Inside a package the left / top edge never crosses the inner padding (16 / 34) and
     * right / bottom are unbounded (the parent expands live); root-level nodes clamp to ±100000.
     */
    function computeNodeResizePending(state: NodeResizeDragState, dx: number, dy: number): PendingGeometry {
        const o = state.startOv;
        const nat = state.natural;
        const nested = state.packageId !== null;
        const minX = nested ? CLASS_GEOM.PKG_PAD : -100000;
        const minY = nested ? CLASS_GEOM.PKG_TAB_H + CLASS_GEOM.PKG_PAD_TOP : -100000;
        const maxSize = 100000;
        let x = o.x;
        let y = o.y;
        let w = o.w;
        let h = o.h;
        if (state.dir.includes("e")) {
            w = Math.max(nat.w, Math.min(maxSize, o.w + dx));
        }
        if (state.dir.includes("w")) {
            const rightEdge = o.x + o.w;
            let nx = Math.max(minX, Math.round(o.x + dx));
            let nw = rightEdge - nx;
            if (nw < nat.w) {
                nw = nat.w;
                nx = rightEdge - nat.w;
            }
            x = nx;
            w = nw;
        }
        if (state.dir.includes("s")) {
            h = Math.max(nat.h, Math.min(maxSize, o.h + dy));
        }
        if (state.dir.includes("n")) {
            const bottomEdge = o.y + o.h;
            let ny = Math.max(minY, Math.round(o.y + dy));
            let nh = bottomEdge - ny;
            if (nh < nat.h) {
                nh = nat.h;
                ny = bottomEdge - nat.h;
            }
            y = ny;
            h = nh;
        }
        const clamp = (v: number): number => Math.max(-100000, Math.min(100000, Math.round(v)));
        return {
            x: clamp(x),
            y: clamp(y),
            w: Math.max(nat.w, Math.min(maxSize, Math.round(w))),
            h: Math.max(nat.h, Math.min(maxSize, Math.round(h)))
        };
    }

    /**
     * v1.8 §17.6: candidate model for a package move / resize commit — the active package override
     * (merged with any stored w / h, rounded like `setPackageLayoutOverride` will store it).
     */
    function modelWithPackagePatch(pkgId: string, patch: PackageLayoutOverride): { model: Model; active: PackageLayoutOverride } {
        const prev = model.layout?.packages?.[pkgId] ?? {};
        const merged: PackageLayoutOverride = { ...prev };
        for (const key of ["x", "y", "w", "h"] as const) {
            const value = patch[key];
            if (typeof value === "number" && Number.isFinite(value)) {
                merged[key] = Math.round(value);
            }
        }
        const next: Model = { ...model, layout: { ...(model.layout ?? {}), packages: { ...(model.layout?.packages ?? {}), [pkgId]: merged } } };
        return { model: next, active: merged };
    }

    /** v1.8 §17.6: candidate model for a class / interface resize commit — the active override {x, y, w, h}. */
    function modelWithNodeResize(nodeId: string, patch: { x: number; y: number; w: number; h: number }): Model {
        const next: ClassifierLayoutOverride = { x: patch.x, y: patch.y, w: patch.w, h: patch.h };
        return { ...model, layout: { ...(model.layout ?? {}), classifiers: { ...(model.layout?.classifiers ?? {}), [nodeId]: next } } };
    }

    /** Candidate model + the overrides yielded by the F1 solver (for final shift / scroll compensation). */
    function withAvoidOverrides(base: Model, result: LegalizeResult): Model {
        const hasClassifiers = Object.keys(result.classifiers).length > 0;
        const hasPackages = Object.keys(result.packages).length > 0;
        if (!hasClassifiers && !hasPackages) {
            return base;
        }
        const layout: ModelLayout = { ...(base.layout ?? {}) };
        if (hasClassifiers) {
            layout.classifiers = { ...(layout.classifiers ?? {}), ...result.classifiers };
        }
        if (hasPackages) {
            layout.packages = { ...(layout.packages ?? {}), ...result.packages };
        }
        return { ...base, layout };
    }

    /** Extra overrides (everything except the active package's own override) + moved keys for the toast suffix. */
    function avoidCommitOf(result: LegalizeResult, activeId: string, activeKind: "node" | "pkg"): AvoidCommit | undefined {
        if (result.count === 0) {
            return undefined;
        }
        const classifiers: Record<string, ClassifierLayoutOverride> = { ...result.classifiers };
        const packages: Record<string, PackageLayoutOverride> = { ...result.packages };
        if (activeKind === "node") {
            delete classifiers[activeId];
        } else {
            delete packages[activeId];
        }
        return { classifiers, packages, moved: result.moved };
    }

    /** 0.11.0 §24.3: automatic-note pins ride in the candidate model so preview == commit geometry. */
    function withNotePins(base: Model, notePins?: Record<string, { x: number; y: number }>): Model {
        if (!notePins || Object.keys(notePins).length === 0) {
            return base;
        }
        return {
            ...base,
            layout: {
                ...(base.layout ?? {}),
                notes: { ...(base.layout?.notes ?? {}), ...notePins }
            }
        };
    }

    /** v1.11 §2.5 (task #102): pins ride along with the dragged package's override (pins never contain pkgId). */
    function withPackagePins(base: Model, pins: PackageDragPins | null): Model {
        if (!pins || (Object.keys(pins.packages).length === 0 && Object.keys(pins.classifiers).length === 0)) {
            return base;
        }
        return {
            ...base,
            layout: {
                ...(base.layout ?? {}),
                packages: { ...(base.layout?.packages ?? {}), ...pins.packages },
                classifiers: { ...(base.layout?.classifiers ?? {}), ...pins.classifiers }
            }
        };
    }

    function commitPackageLayout(
        pkgId: string,
        patch: PackageLayoutOverride,
        frozenShift: { x: number; y: number } | null,
        toastText: string,
        push = false,
        pins: PackageDragPins | null = null,
        movePkgStart?: { x: number; y: number },
        notePins?: Record<string, { x: number; y: number }>,
        previewShift?: { x: number; y: number } | null
    ): void {
        // v1.8 §17.5 / §17.6: legalise the commit before leaving the drag view — package moves use the
        // default mode (active = the dragged package), resizes pass `push: true` (pressed shapes yield).
        // v1.11 §2.5 / §17.4 #2 / §17.7 (task #102): the candidate already carries the pins that keep
        // every other automatic shape at its drag-start position; a package MOVE additionally passes
        // `movePkg` so a grown ancestor frame makes the dragged package yield (probe-validated) and
        // the drag-start relative position serves as the fallback spot.
        const lang = currentExportLang();
        const candidate = modelWithPackagePatch(pkgId, patch);
        const candidateModel = withPackagePins(withNotePins(candidate.model, notePins), pins);
        const legalizeOpts: LegalizeOptions = { push };
        if (!push) {
            legalizeOpts.movePkg = pkgId;
            if (movePkgStart) {
                legalizeOpts.movePkgStart = movePkgStart;
            }
        }
        const result = legalizeModel(candidateModel, lang, [`pkg:${pkgId}`], legalizeOpts);
        const finalActive: PackageLayoutOverride = result.packages[pkgId] ?? candidate.active;
        const avoid = avoidCommitOf(result, pkgId, "pkg");
        const finalModel = withAvoidOverrides(candidateModel, result);
        const nextShift = frozenShift ? computeClassLayout(finalModel, lang).shift : null;
        // After a root drag the normalized layout may shift the whole diagram; compensate the scroll
        // once (0.11.0 AC-397 investigation: the frozen-frame preview keeps the drag-start
        // normalization, so the preview shift equals `frozenShift` — the base stays the frozen
        // frame; a real-machine divergence is being instrumented separately).
        const extraLeft = frozenShift && nextShift ? (nextShift.x - frozenShift.x) * zoom : 0;
        const extraTop = frozenShift && nextShift ? (nextShift.y - frozenShift.y) * zoom : 0;
        // 0.11.0 AC-397 instrumentation (no-op unless enabled in the console):
        //   localStorage.setItem("uml-resize-debug", "1") → run one w/n resize → copy the log.
        const resizeDebugEnabled = (() => {
            try {
                return window.localStorage.getItem("uml-resize-debug") === "1";
            } catch {
                return false;
            }
        })();
        const scrollerEl = svgEl?.closest(".uml-canvas-scroll") as HTMLElement | null;
        const debugScroll = (): { applied: number; max: number } => {
            const applied = scrollerEl ? scrollerEl.scrollLeft : -1;
            const clientWidth = scrollerEl ? scrollerEl.clientWidth : -1;
            const scrollWidth = scrollerEl ? scrollerEl.scrollWidth : -1;
            return { applied, max: Math.max(0, scrollWidth - clientWidth) };
        };
        const beforeScroll = resizeDebugEnabled ? debugScroll() : null;
        const view = leaveDragView(extraLeft, extraTop);
        onCommitPackageLayout(pkgId, finalActive, avoid, pins ?? undefined, notePins);
        // Clamp to the new (possibly wider) page once the committed layout has rendered.
        //
        // 0.11.0 AC-397 final fix: the synchronous write above runs BEFORE the store update renders,
        // so the svg still has its pre-commit width and the browser can CLAMP scrollLeft/Top (real
        // machine evidence: requested 300, applied 279 — the residual is the visible jump when the
        // tick re-scroll below does not land). Cover the residual as a stage visual offset until the
        // re-render lets the scroll land, then drop the cover; a short retry loop re-applies the
        // scroll in case the first tick still sees the old width.
        if (view && (extraLeft !== 0 || extraTop !== 0)) {
            const targetLeft = view.left + extraLeft;
            const targetTop = view.top + extraTop;
            const residualLeft = extraLeft - (view.scroller.scrollLeft - view.left);
            const residualTop = extraTop - (view.scroller.scrollTop - view.top);
            const stage = view.stage;
            const residualCover = stage !== null && (Math.abs(residualLeft) > 0.5 || Math.abs(residualTop) > 0.5);
            if (residualCover) {
                stage.style.transform = `translate(${-residualLeft}px, ${-residualTop}px)`;
            }
            if (resizeDebugEnabled) {
                const after = debugScroll();
                console.debug(
                    "[uml-resize] pkg=" + pkgId,
                    "frozenShift=" + JSON.stringify(frozenShift),
                    "nextShift=" + JSON.stringify(nextShift),
                    "extraLeft=" + extraLeft,
                    "zoom=" + zoom,
                    "scroll before/after leave=" + JSON.stringify(beforeScroll) + "->" + JSON.stringify(after),
                    "requested=" + targetLeft,
                    "residual=" + residualLeft + "/" + residualTop,
                    "cover=" + residualCover
                );
            }
            let attempts = 0;
            const resettle = async (): Promise<void> => {
                await tick();
                if (!view.scroller.isConnected) {
                    return;
                }
                view.scroller.scrollLeft = targetLeft;
                view.scroller.scrollTop = targetTop;
                attempts += 1;
                const settled =
                    Math.abs(view.scroller.scrollLeft - targetLeft) <= 0.5 && Math.abs(view.scroller.scrollTop - targetTop) <= 0.5;
                if (resizeDebugEnabled) {
                    console.debug("[uml-resize] resettle attempt=" + attempts, "target=" + targetLeft, "final=" + debugScroll().applied, "settled=" + settled);
                }
                if (!settled && attempts < 4) {
                    await resettle();
                    return;
                }
                if (stage) {
                    stage.style.transform = "";
                }
            };
            void resettle();
        }
        if (toastText !== "") {
            onToast(appendAvoidSuffix(toastText, avoid ? avoidSuffixText(model, result.moved) : ""));
        }
    }

    /** 8 resize handles around a box; screen-constant ~8px dots (÷ zoom) with a 20px hit area. */
    function handleGeometry(b: { x: number; y: number; w: number; h: number }) {
        const z = zoom > 0 ? zoom : 1;
        const size = Math.max(4, Math.min(18, 8 / z));
        const hit = Math.max(8, Math.min(30, 20 / z));
        const dirs: Array<{ dir: string; x: number; y: number; cursor: string }> = [
            { dir: "nw", x: b.x, y: b.y, cursor: "nwse-resize" },
            { dir: "n", x: b.x + b.w / 2, y: b.y, cursor: "ns-resize" },
            { dir: "ne", x: b.x + b.w, y: b.y, cursor: "nesw-resize" },
            { dir: "e", x: b.x + b.w, y: b.y + b.h / 2, cursor: "ew-resize" },
            { dir: "se", x: b.x + b.w, y: b.y + b.h, cursor: "nwse-resize" },
            { dir: "s", x: b.x + b.w / 2, y: b.y + b.h, cursor: "ns-resize" },
            { dir: "sw", x: b.x, y: b.y + b.h, cursor: "nesw-resize" },
            { dir: "w", x: b.x, y: b.y + b.h / 2, cursor: "ew-resize" }
        ];
        return { size, hit, dirs };
    }

    /** 0.10.0 §23.2.7: multi-selection active (≥ 2 selected) → hide resize handles / ＋ handles / waypoint handles. */
    const multiOn = $derived(multiSelection !== null && multiSelection.length >= 2);

    const pkgHandles = $derived.by(() => {
        if (multiOn || selection?.type !== "package") {
            return null;
        }
        const b = layout.pkgBoxes[selection.id];
        if (!b) {
            return null;
        }
        return { id: selection.id, ...handleGeometry(b) };
    });

    // v0.2.0 §10.10: a selected class / interface shows its own 8 resize handles (a selected package
    // only shows the package handles; nothing is shown when nothing is selected).
    const nodeHandles = $derived.by(() => {
        if (multiOn || selection?.type !== "classifier") {
            return null;
        }
        const b = layout.boxes[selection.id];
        if (!b) {
            return null;
        }
        return { id: selection.id, ...handleGeometry(b) };
    });

    // v1.7 §14.3: waypoint handles appear only when the relation is selected and has a manual route
    // (or while a route drag is in flight — during the drag they render from the transient pending
    // waypoints through the layout, so they never disappear while dragging).
    const routeHandles = $derived.by(() => {
        if (multiOn || selection?.type !== "relation") {
            return null;
        }
        const id = selection.id;
        const routeDragging = drag !== null && drag.active && (drag.kind === "route-move" || drag.kind === "route-point-move") && drag.relationId === id;
        const hasManual = (model.layout?.relations?.[id]?.length ?? 0) > 0;
        if (!hasManual && !routeDragging) {
            return null;
        }
        const geo = layout.edges[id];
        if (!geo || geo.waypoints.length === 0) {
            return null;
        }
        const draggingIndex = drag !== null && drag.active && drag.kind === "route-point-move" && drag.relationId === id ? drag.index : -1;
        return { id, points: geo.waypoints, draggingIndex };
    });

    const routeDragging = $derived(drag !== null && drag.active && (drag.kind === "route-move" || drag.kind === "route-point-move"));

    // During a package drag/resize the canvas overflow becomes visible so a package can be drawn over
    // adjacent panes when dragged past the page origin (AC-49). An overflow: visible scroller is no
    // longer a scroll container (its scrollLeft snaps to 0), so capture the scroll offset, keep the
    // stage visually in place with a transform while dragging, and restore + compensate on release.
    interface DragViewState {
        pane: HTMLElement;
        scroller: HTMLElement;
        stage: HTMLElement | null;
        left: number;
        top: number;
    }
    let dragView: DragViewState | null = null;

    function enterDragView(): void {
        if (dragView || !svgEl) {
            return;
        }
        const pane = svgEl.closest(".uml-canvas-pane") as HTMLElement | null;
        const scroller = svgEl.closest(".uml-canvas-scroll") as HTMLElement | null;
        if (!pane || !scroller) {
            return;
        }
        const left = scroller.scrollLeft;
        const top = scroller.scrollTop;
        const stage = scroller.querySelector(".uml-canvas-stage") as HTMLElement | null;
        if (stage && (left !== 0 || top !== 0)) {
            stage.style.transform = `translate(${-left}px, ${-top}px)`;
        }
        dragView = { pane, scroller, stage, left, top };
        pane.classList.add("is-pkg-drag");
        scroller.classList.add("is-pkg-drag");
    }

    function leaveDragView(extraLeft = 0, extraTop = 0): DragViewState | null {
        if (!dragView) {
            return null;
        }
        const view = dragView;
        dragView = null;
        if (view.stage) {
            view.stage.style.transform = "";
        }
        view.pane.classList.remove("is-pkg-drag");
        view.scroller.classList.remove("is-pkg-drag");
        view.scroller.scrollLeft = view.left + extraLeft;
        view.scroller.scrollTop = view.top + extraTop;
        return view;
    }

    /** Drag-start snapshot for a note drag: every note's world box (page − shift) + minimal frozen frame. */
    function makeNoteFrozenFrame(): { frame: FrozenLayoutFrame; notes: Record<string, Box> } {
        const { shift } = layout;
        const notes: Record<string, Box> = {};
        for (const note of model.notes ?? []) {
            const box = layout.noteBoxes[note.id];
            if (box) {
                notes[note.id] = { x: box.x - shift.x, y: box.y - shift.y, w: box.w, h: box.h };
            }
        }
        return {
            frame: { roots: {}, shift: { x: shift.x, y: shift.y }, minWidth: layout.width, minHeight: layout.height },
            notes
        };
    }

    /** Pending world top-left of the dragged note: drag-start world + pointer delta ÷ zoom, rounded, clamped ±100000. */
    function computeNotePending(state: NoteMoveDragState, clientX: number, clientY: number): { x: number; y: number } | null {
        if (!state.startWorld) {
            return null;
        }
        const scale = zoom > 0 ? zoom : 1;
        const clamp = (value: number): number => Math.max(LAYOUT_COORD_MIN, Math.min(LAYOUT_COORD_MAX, Math.round(value)));
        return {
            x: clamp(state.startWorld.x + (clientX - state.x0) / scale),
            y: clamp(state.startWorld.y + (clientY - state.y0) / scale)
        };
    }

    function startLinkDrag(sourceId: string, event: PointerEvent): void {
        drag = { kind: "link", sourceId, x0: event.clientX, y0: event.clientY, active: false, gx: 0, gy: 0, hoverId: null, hoverOk: false };
        lnkPin(sourceId);
        window.addEventListener("pointermove", onDragMove);
        window.addEventListener("pointerup", onDragUp);
        window.addEventListener("pointercancel", onDragCancel);
        event.preventDefault();
    }

    // ---- 0.10.0 §23.2 multi-select + group move (ClassPreview side) ----

    /**
     * Resolves a Shift+click target to a multi item (§23.2.2 A1): note label / dashed note link,
     * class / interface, package. Handles (resize / ＋ / waypoint), relations and blank canvas → null
     * (Shift + click = no reaction, selection unchanged).
     */
    function shiftMultiItemAt(closest: (selector: string) => Element | null): ClassMultiItem | null {
        if (
            closest(".uml-lnk-dot") !== null ||
            closest("[data-lnk-hit]") !== null ||
            closest("[data-node-handle]") !== null ||
            closest("[data-pkg-handle]") !== null ||
            closest("[data-route-point]") !== null
        ) {
            return null;
        }
        const noteEl = closest("[data-note]");
        if (noteEl) {
            const id = noteEl.getAttribute("data-note") ?? "";
            return (model.notes ?? []).some((note) => note.id === id) ? { type: "note", id } : null;
        }
        const noteLinkEl = closest("[data-note-link]");
        if (noteLinkEl) {
            const id = noteLinkEl.getAttribute("data-note-link") ?? "";
            return (model.notes ?? []).some((note) => note.id === id) ? { type: "note", id } : null;
        }
        const nodeEl = closest("[data-node]");
        if (nodeEl) {
            const id = nodeEl.getAttribute("data-node") ?? "";
            return classifierOf(id) ? { type: "classifier", id } : null;
        }
        const pkgEl = closest("[data-pkg]");
        if (pkgEl) {
            const id = pkgEl.getAttribute("data-pkg") ?? "";
            return findPackage(model, id) ? { type: "package", id } : null;
        }
        return null;
    }

    /** Starts a group-move drag state with the drag-start snapshot (§23.2.3). */
    function startGroupDrag(
        event: PointerEvent,
        pressType: "package" | "classifier" | "note",
        pressId: string,
        items: ClassMultiItem[],
        toggleOut: ClassMultiItem | null,
        collapseOnClick = false
    ): void {
        const lang = currentExportLang();
        const start = snapshotClassGroupMove(model, computeClassLayout(model, lang));
        drag = {
            kind: "group-move",
            pressType,
            pressId,
            x0: event.clientX,
            y0: event.clientY,
            active: false,
            items,
            start,
            dx: 0,
            dy: 0,
            toggleOut,
            collapseOnClick
        };
        window.addEventListener("pointermove", onDragMove);
        window.addEventListener("pointerup", onDragUp);
        window.addEventListener("pointercancel", onDragCancel);
        event.preventDefault();
    }

    /**
     * Shift + left click (§23.2.1 / §23.2.2 / AC-339 / AC-343 / AC-347):
     * - on a selected item while a multi set is active → press starts a group drag (≥ 5px);
     *   a release without moving toggles that item out;
     * - on a selected item when only a plain single selection exists → toggles it out at once;
     * - on an unselected item → joins immediately (becomes the primary selection); when the set
     *   then holds ≥ 2 items a group drag starts (dragging moves the group including the new item,
     *   releasing without moving simply keeps the added item).
     */
    function handleShiftPointerDown(event: PointerEvent, closest: (selector: string) => Element | null): void {
        const item = shiftMultiItemAt(closest);
        if (!item) {
            return;
        }
        event.preventDefault();
        const active = multiOn ? (multiSelection ?? []) : null;
        const primary = active ? active[active.length - 1] : classMultiItemOf(selection);
        if (isItemInActiveSelection(item)) {
            if (active) {
                startGroupDrag(event, item.type, item.id, active.slice(), item);
            } else {
                onMultiChange?.(toggleMultiSelection<ClassMultiItem>(null, primary, item));
            }
            return;
        }
        const next = toggleMultiSelection<ClassMultiItem>(active, primary, item);
        onMultiChange?.(next);
        if (next.multi) {
            startGroupDrag(event, item.type, item.id, next.multi, null);
        }
    }

    /** 0.10.0 §23.2.2 (A5): the drop chip is shown only for the pressed item of a group drag (classifier only). */
    function groupMoveChip(state: GroupMoveDragState): { text: string; kind: MoveChipKind; x: number; y: number; w: number; h: number; bg: string } | null {
        if (state.pressType !== "classifier") {
            return null;
        }
        const startBox = state.start.boxes[state.pressId];
        if (!startBox) {
            return null;
        }
        const cx = startBox.x + startBox.w / 2 + state.dx;
        const cy = startBox.y + startBox.h / 2 + state.dy;
        const target = innermostPackageAt(model, state.start.pkgBoxes, { x: cx, y: cy });
        const current = state.start.classifierPkg[state.pressId] ?? null;
        const base = moveChip(target, current);
        const w = Math.round(estTextWidth(base.text, 11.5)) + 18;
        const h = 22;
        const bx = startBox.x + state.dx;
        const by = startBox.y + state.dy;
        let x = bx + startBox.w + 10;
        let y = by + 4;
        if (x + w > layout.width - 4) {
            x = Math.max(4, bx - w - 10);
        }
        x = Math.max(4, x);
        y = Math.max(4, Math.min(y, layout.height - h - 4));
        const bg = base.kind === "out" ? "#b45309" : base.kind === "free" ? "#475569" : "#2563eb";
        return { ...base, x, y, w, h, bg };
    }

    function onPointerDown(event: PointerEvent): void {
        if (event.button !== 0 || !interactive) {
            return;
        }
        const target = event.target as Element | null;
        const closest = (selector: string): Element | null =>
            target && typeof target.closest === "function" ? target.closest(selector) : null;
        if (drag) {
            const wasLink = drag.kind === "link";
            endDragListeners();
            leaveDragView();
            drag = null;
            if (wasLink) {
                lnkRelease(lnkLastPt ? { ...lnkLastPt } : null);
            }
        }
        // 0.10.0 §23.2.2 (A1): Shift + left click toggles the multi-selection of an element.
        // 0.15.0 §28.6 (AC-542): Shift + blank drag = additive marquee (merges hits into the multi set);
        // Shift + blank click (< 5px) = no reaction (selection unchanged).
        if (event.shiftKey) {
            const blank = blankCanvasPress(event, closest);
            handleShiftPointerDown(event, closest);
            if (blank) {
                startMarquee(event, true);
            }
            return;
        }
        // v1.5 §11.4: the notes layer is topmost — [data-note] (drag / select) and [data-note-link]
        // (dashed-line hit area → select only) are handled before handles / nodes / edges / packages.
        const noteEl = closest("[data-note]");
        if (noteEl) {
            const noteId = noteEl.getAttribute("data-note") ?? "";
            // 0.10.0 §23.2.3 (AC-345 / AC-346): pressing a selected note while a multi set is active
            // starts a group drag; pressing an unselected note collapses the multi set (single drag).
            if (multiOn && isMultiMember("note", noteId)) {
                startGroupDrag(event, "note", noteId, (multiSelection ?? []).slice(), null, true);
                return;
            }
            if (multiOn) {
                onMultiClear?.();
            }
            const box = layout.noteBoxes[noteId];
            drag = {
                kind: "note-move",
                noteId,
                x0: event.clientX,
                y0: event.clientY,
                active: false,
                startWorld: box ? { x: box.x - layout.shift.x, y: box.y - layout.shift.y } : null,
                pending: null,
                frozen: null,
                frozenNotes: null
            };
            window.addEventListener("pointermove", onDragMove);
            window.addEventListener("pointerup", onDragUp);
            window.addEventListener("pointercancel", onDragCancel);
            event.preventDefault();
            return;
        }
        const noteLinkEl = closest("[data-note-link]");
        if (noteLinkEl) {
            onSelect({ type: "note", id: noteLinkEl.getAttribute("data-note-link") ?? "" });
            return;
        }
        // v1.7 §14.6: waypoint handles sit above the ＋ hit layer — checked before it so a visible
        // handle is never stolen by an invisible ＋ hot circle underneath.
        const routePointEl = closest("[data-route-point]");
        if (routePointEl) {
            const key = routePointEl.getAttribute("data-route-point") ?? "";
            const sep = key.lastIndexOf(":");
            const relationId = sep >= 0 ? key.slice(0, sep) : "";
            const index = sep >= 0 ? Number(key.slice(sep + 1)) : -1;
            const geo = layout.edges[relationId];
            const shift = layout.shift;
            if (geo && Number.isInteger(index) && index >= 0 && index < geo.waypoints.length) {
                drag = {
                    kind: "route-point-move",
                    relationId,
                    index,
                    x0: event.clientX,
                    y0: event.clientY,
                    active: false,
                    startWaypoints: geo.waypoints.map((p) => ({ x: p.x - shift.x, y: p.y - shift.y })),
                    pending: null,
                    frozen: null
                };
                window.addEventListener("pointermove", onDragMove);
                window.addEventListener("pointerup", onDragUp);
                window.addEventListener("pointercancel", onDragCancel);
                event.preventDefault();
                return;
            }
        }
        // v1.6 §13.4: the ＋ transparent hit layer sits above the resize handles — checked before the
        // package / node handles so the hot circle wins over ne / e while the node is selected.
        const lnkHitEl = closest("[data-lnk-hit]");
        if (lnkHitEl) {
            const sourceId = lnkHitEl.getAttribute("data-lnk-hit") ?? "";
            if (classifierOf(sourceId) && layout.boxes[sourceId]) {
                startLinkDrag(sourceId, event);
                return;
            }
        }
        const handleEl = closest("[data-pkg-handle]");
        if (handleEl && pkgHandles) {
            const dir = handleEl.getAttribute("data-pkg-handle") ?? "";
            const geo = packageStartGeometry(pkgHandles.id);
            if (geo && dir !== "") {
                const natural = layout.pkgNatural[pkgHandles.id] ?? { w: geo.startOv.w, h: geo.startOv.h };
                // 0.11.0 §24.3 (AC-397–AC-400): the resize pins every inner member at its screen
                // position; the shrink lower bound = content bounding box + padding (empty
                // packages keep the natural minimums).
                const resizeSnap = freezePackageResize(model, layout, pkgHandles.id);
                const bounds: { minW: number; minH: number } = resizeSnap
                    ? packageResizeMinSize(resizeSnap, { minW: natural.w, minH: natural.h }, {
                          west: dir.includes("w"),
                          north: dir.includes("n")
                      })
                    : { minW: natural.w, minH: natural.h };
                drag = {
                    kind: "pkg-resize",
                    pkgId: pkgHandles.id,
                    dir,
                    x0: event.clientX,
                    y0: event.clientY,
                    active: false,
                    startOv: geo.startOv,
                    parentId: geo.parentId,
                    minW: bounds.minW,
                    minH: bounds.minH,
                    pending: null,
                    ...makePackageFreeze(pkgHandles.id),
                    resize: resizeSnap,
                    previewShift: null
                };
                window.addEventListener("pointermove", onDragMove);
                window.addEventListener("pointerup", onDragUp);
                window.addEventListener("pointercancel", onDragCancel);
                event.preventDefault();
                return;
            }
        }
        // v0.2.0 §10.10: class / interface resize handles (checked before the node body).
        const nodeHandleEl = closest("[data-node-handle]");
        if (nodeHandleEl && nodeHandles) {
            const dir = nodeHandleEl.getAttribute("data-node-handle") ?? "";
            const classifier = classifierOf(nodeHandles.id);
            const box = layout.boxes[nodeHandles.id];
            if (classifier && box && dir !== "") {
                const packageId = classifier.packageId ?? null;
                const pkgBox = packageId !== null ? layout.pkgBoxes[packageId] : undefined;
                const committed = model.layout?.classifiers?.[nodeHandles.id];
                // Manual nodes start from their stored {x, y}; auto-layout nodes freeze their current
                // layout position as a manual override first, then carry w / h (§10.10).
                const startOv = committed
                    ? { x: Math.round(committed.x), y: Math.round(committed.y), w: box.w, h: box.h }
                    : {
                          x: Math.round(box.x - (pkgBox ? pkgBox.x : layout.shift.x)),
                          y: Math.round(box.y - (pkgBox ? pkgBox.y : layout.shift.y)),
                          w: box.w,
                          h: box.h
                      };
                const natural = nodeMetrics(classifier, umlLabels(currentExportLang()));
                drag = {
                    kind: "node-resize",
                    nodeId: nodeHandles.id,
                    dir,
                    x0: event.clientX,
                    y0: event.clientY,
                    active: false,
                    packageId,
                    startOv,
                    natural: { w: natural.w, h: natural.h },
                    pending: null
                };
                window.addEventListener("pointermove", onDragMove);
                window.addEventListener("pointerup", onDragUp);
                window.addEventListener("pointercancel", onDragCancel);
                event.preventDefault();
                return;
            }
        }
        const nodeEl = closest("[data-node]");
        if (nodeEl) {
            const sourceId = nodeEl.getAttribute("data-node") ?? "";
            if (closest(".uml-lnk-dot")) {
                // Right-edge ＋ handle → relation link drag (fallback when the event target is the dot itself).
                startLinkDrag(sourceId, event);
                return;
            }
            // 0.10.0 §23.2.3: pressing a selected class / interface while a multi set is active starts a
            // group drag; pressing an unselected one collapses the multi set → plain single drag.
            if (multiOn && isMultiMember("classifier", sourceId)) {
                startGroupDrag(event, "classifier", sourceId, (multiSelection ?? []).slice(), null, true);
                return;
            }
            if (multiOn) {
                onMultiClear?.();
            }
            // Node body → free positioning + package ownership drag (spec v1.3 §2.9).
            const box = layout.boxes[sourceId];
            drag = {
                kind: "node-move",
                sourceId,
                x0: event.clientX,
                y0: event.clientY,
                active: false,
                startBox: box ? { x: box.x, y: box.y, w: box.w, h: box.h } : null,
                startWorld: box ? { x: box.x - layout.shift.x, y: box.y - layout.shift.y } : null,
                targetPkgId: classifierOf(sourceId)?.packageId ?? null,
                pending: null,
                frozen: null
            };
            window.addEventListener("pointermove", onDragMove);
            window.addEventListener("pointerup", onDragUp);
            window.addEventListener("pointercancel", onDragCancel);
            event.preventDefault();
            return;
        }
        const edgeEl = closest("[data-edge]");
        if (edgeEl) {
            const relationId = edgeEl.getAttribute("data-edge") ?? "";
            // v1.7 §14.2: press selects the relation at once; moving ≥ 5px enters route-move.
            onSelect({ type: "relation", id: relationId });
            const geo = layout.edges[relationId];
            if (geo) {
                const shift = layout.shift;
                const startCurve = geo.points.map((p) => ({ x: p.x - shift.x, y: p.y - shift.y }));
                const view = clientToView(event.clientX, event.clientY);
                const hit = nearestRouteSegment(startCurve, { x: view.x - shift.x, y: view.y - shift.y });
                drag = {
                    kind: "route-move",
                    relationId,
                    x0: event.clientX,
                    y0: event.clientY,
                    active: false,
                    startCurve,
                    segment: hit.index,
                    pending: null,
                    frozen: null
                };
                window.addEventListener("pointermove", onDragMove);
                window.addEventListener("pointerup", onDragUp);
                window.addEventListener("pointercancel", onDragCancel);
                event.preventDefault();
            }
            return;
        }
        const pkgEl = closest("[data-pkg]");
        if (pkgEl) {
            const pid = pkgEl.getAttribute("data-pkg") ?? "";
            // 0.10.0 §23.2.3: pressing a selected package while a multi set is active starts a group drag
            // (selection kept); any other package press selects it plainly (clears the multi set).
            if (multiOn && isMultiMember("package", pid)) {
                startGroupDrag(event, "package", pid, (multiSelection ?? []).slice(), null, true);
                return;
            }
            onSelect({ type: "package", id: pid });
            const geo = packageStartGeometry(pid);
            if (geo) {
                drag = {
                    kind: "pkg-move",
                    pkgId: pid,
                    x0: event.clientX,
                    y0: event.clientY,
                    active: false,
                    startOv: geo.startOv,
                    parentId: geo.parentId,
                    pending: null,
                    ...makePackageFreeze(pid)
                };
                window.addEventListener("pointermove", onDragMove);
                window.addEventListener("pointerup", onDragUp);
                window.addEventListener("pointercancel", onDragCancel);
                event.preventDefault();
            }
            return;
        }
        // 0.15.0 §28.6 (AC-541): a blank press only goes pending — the selection is cleared on a < 5px
        // release (or replaced by the marquee hits on an active drag), never on pointerdown.
        startMarquee(event, false);
    }

    /**
     * 0.15.0 §28.6 (AC-543): true when the press landed on truly blank canvas — not on any element /
     * handle / relation. Shift + press on a relation / package / handle still has its old meaning
     * (ignored or toggled); only the blank canvas starts a marquee.
     */
    function blankCanvasPress(event: PointerEvent, closest: (selector: string) => Element | null): boolean {
        if (event.shiftKey) {
            // Shift + press on a known multi item keeps the 0.10.0 toggle behaviour (no marquee).
            if (shiftMultiItemAt(closest) !== null) {
                return false;
            }
            const target = event.target as Element | null;
            return (
                closest("[data-edge]") === null &&
                closest("[data-route-point]") === null &&
                closest("[data-node-handle]") === null &&
                closest("[data-pkg-handle]") === null &&
                closest("[data-lnk-hit]") === null &&
                closest(".uml-lnk-dot") === null &&
                !(target !== null && typeof target.matches === "function" && target.matches(".uml-pkg-frame"))
            );
        }
        return true;
    }

    /** Starts a pending marquee (not a drag yet): the release / move handlers live on window. */
    function startMarquee(event: PointerEvent, additive: boolean): void {
        const start = clientToView(event.clientX, event.clientY);
        drag = { kind: "marquee", x0: event.clientX, y0: event.clientY, active: false, additive, x: start.x, y: start.y };
        window.addEventListener("pointermove", onDragMove);
        window.addEventListener("pointerup", onDragUp);
        window.addEventListener("pointercancel", onDragCancel);
        if (additive) {
            event.preventDefault();
        }
    }

    /**
     * 0.15.0 §28.6: release point → view rect. Both corners go through clientToView, so the rect
     * matches the current zoom; a pending marquee is reported inactive (caller decides: clear / no-op).
     */
    function releaseMarquee(state: MarqueeDragState, event: PointerEvent): { active: boolean; additive: boolean; rect: Box } {
        const a = clientToView(state.x0, state.y0);
        const b = clientToView(event.clientX, event.clientY);
        return { active: state.active, additive: state.additive, rect: normalizeRect(a.x, a.y, b.x, b.y) };
    }

    /** 0.15.0 §28.6: current marquee rect in view coordinates (null while pending / inactive). */
    const marqueeRect = $derived.by(() => {
        if (!drag || drag.kind !== "marquee" || !drag.active) {
            return null;
        }
        const a = clientToView(drag.x0, drag.y0);
        return normalizeRect(a.x, a.y, drag.x, drag.y);
    });

    function endDragListeners(): void {
        window.removeEventListener("pointermove", onDragMove);
        window.removeEventListener("pointerup", onDragUp);
        window.removeEventListener("pointercancel", onDragCancel);
    }

    function onDragMove(event: PointerEvent): void {
        if (!drag) {
            return;
        }
        const dist = Math.hypot(event.clientX - drag.x0, event.clientY - drag.y0);
        if (drag.kind === "marquee") {
            if (!drag.active) {
                if (dist < 5) {
                    return;
                }
                drag.active = true;
                onMarqueeStart?.();
            }
            const view = clientToView(event.clientX, event.clientY);
            drag.x = view.x;
            drag.y = view.y;
            return;
        }
        if (drag.kind === "link") {
            if (!drag.active) {
                if (dist < 5) {
                    return;
                }
                drag.active = true;
            }
            const view = clientToView(event.clientX, event.clientY);
            drag.gx = view.x;
            drag.gy = view.y;
            const hitId = nodeUnderPoint(event.clientX, event.clientY);
            if (hitId) {
                const check = hitId === drag.sourceId ? { ok: false } : checkLink(drag.sourceId, hitId);
                drag.hoverId = hitId;
                drag.hoverOk = check.ok;
            } else {
                drag.hoverId = null;
                drag.hoverOk = false;
            }
            return;
        }
        const scale = zoom > 0 ? zoom : 1;
        if (drag.kind === "group-move") {
            // 0.10.0 §23.2.3 (AC-345): ≥ 5px activates the 1:1 group preview (÷ zoom); only the pressed
            // item shows the ownership chip (groupMoveChip in the template).
            if (!drag.active) {
                if (dist < 5) {
                    return;
                }
                drag.active = true;
                enterDragView();
            }
            drag.dx = (event.clientX - drag.x0) / scale;
            drag.dy = (event.clientY - drag.y0) / scale;
            return;
        }
        if (drag.kind === "node-move") {
            // node-move (v1.3): the node itself follows the pointer 1:1 (÷ zoom) with a frozen scene;
            // the drop target is the innermost package under the pointer (geometric hit).
            if (!drag.active) {
                if (dist < 5) {
                    return;
                }
                drag.frozen = makeNodeFrozenFrame(drag.sourceId);
                drag.active = true;
                enterDragView();
            }
            drag.pending = computeNodePending(drag, event.clientX, event.clientY);
            return;
        }
        if (drag.kind === "pkg-move") {
            if (!drag.active) {
                if (dist < 5) {
                    return;
                }
                drag.active = true;
                enterDragView();
            }
            const dx = (event.clientX - drag.x0) / scale;
            const dy = (event.clientY - drag.y0) / scale;
            drag.pending = computeMovePending(drag, dx, dy);
            return;
        }
        if (drag.kind === "note-move") {
            // v1.5 §11.4: 5px threshold; the dragged note follows the pointer 1:1 (÷ zoom) in world
            // coordinates while every other note keeps its drag-start snapshot box.
            if (!drag.active) {
                if (dist < 5) {
                    return;
                }
                const snapshot = makeNoteFrozenFrame();
                drag.frozen = snapshot.frame;
                drag.frozenNotes = snapshot.notes;
                drag.active = true;
                enterDragView();
            }
            drag.pending = computeNotePending(drag, event.clientX, event.clientY);
            return;
        }
        if (drag.kind === "route-move" || drag.kind === "route-point-move") {
            // v1.7 §14.2 / §14.3 / §14.7: 5px threshold; minimal frozen frame (shift + page minimum fixed);
            // the grabbed segment is translated / the grabbed waypoint moved 1:1 in world coordinates.
            if (!drag.active) {
                if (dist < 5) {
                    return;
                }
                const startLayout = layout;
                drag.frozen = {
                    roots: {},
                    shift: { x: startLayout.shift.x, y: startLayout.shift.y },
                    minWidth: startLayout.width,
                    minHeight: startLayout.height
                };
                drag.active = true;
                enterDragView();
            }
            const dx = (event.clientX - drag.x0) / scale;
            const dy = (event.clientY - drag.y0) / scale;
            if (drag.kind === "route-move") {
                if (drag.startCurve) {
                    drag.pending = translateRouteSegment(drag.startCurve, drag.segment, dx, dy);
                }
            } else if (drag.startWaypoints) {
                drag.pending = moveRoutePoint(drag.startWaypoints, drag.index, dx, dy);
            }
            return;
        }
        if (drag.kind === "pkg-resize") {
            if (!drag.active) {
                if (dist < 3) {
                    return;
                }
                drag.active = true;
                enterDragView();
            }
            const dx = (event.clientX - drag.x0) / scale;
            const dy = (event.clientY - drag.y0) / scale;
            drag.pending = computeResizePending(drag, dx, dy);
            // AC-397: remember the preview's normalized shift at every move — the release
            // compensation must be relative to THIS (the drag view absorbed it), not to drag start.
            drag.previewShift = { x: layout.shift.x, y: layout.shift.y };
            return;
        }
        if (drag.kind === "node-resize") {
            if (!drag.active) {
                if (dist < 3) {
                    return;
                }
                drag.active = true;
                enterDragView();
            }
            const dx = (event.clientX - drag.x0) / scale;
            const dy = (event.clientY - drag.y0) / scale;
            drag.pending = computeNodeResizePending(drag, dx, dy);
        }
    }

    function onDragUp(event: PointerEvent): void {
        if (!drag) {
            return;
        }
        endDragListeners();
        const state = drag;
        drag = null;
        if (state.kind === "marquee") {
            // 0.15.0 §28.6 (AC-538–544): a pending marquee's < 5px release = blank click (clears the
            // selection unless Shift was held); an active marquee writes applyMarquee(base, hits, additive).
            const release = releaseMarquee(state, event);
            if (!release.active) {
                if (!release.additive) {
                    onMarqueeClear?.();
                }
                return;
            }
            const base = state.additive ? (multiSelection ?? []) : null;
            const hits = classMarqueeItems(model, layout, release.rect);
            const res = applyMarquee<ClassMultiItem>(base, hits, state.additive);
            onMarqueeChange?.(res);
            if (res.selection === null) {
                onToast(t("toastMarqueeEmpty"));
            } else {
                onToast(tf("toastMarqueeSelected", { n: Math.max(1, res.multi?.length ?? 1) }));
            }
            return;
        }
        if (state.kind === "link") {
            // v1.6 §13.6: re-evaluate the hover at the release point (node → shows after 90ms, else 400ms grace).
            lnkRelease({ x: event.clientX, y: event.clientY });
        }
        if (state.kind === "group-move") {
            // 0.10.0 §23.2.2 (A5) / §23.2.3–§23.2.5: release < 5px = toggle out (Shift press on a selected
            // item) or collapse to a plain single selection (plain press); ≥ 5px = commit the whole group.
            if (!state.active) {
                if (state.toggleOut) {
                    // Shift + press on a selected item, release < 5px → toggle it out.
                    const active = state.items;
                    const primary = active[active.length - 1];
                    onMultiChange?.(toggleMultiSelection<ClassMultiItem>(active, primary, state.toggleOut));
                } else if (state.collapseOnClick) {
                    // Plain click on a selected item → collapse to a plain single selection.
                    onSelect({ type: state.pressType, id: state.pressId });
                }
                // Shift + press on an unselected item: the item was already added on press — pure add.
                return;
            }
            leaveDragView();
            onGroupMoveCommit?.(state.items, { dx: state.dx, dy: state.dy });
            return;
        }
        if (state.kind === "pkg-move" || state.kind === "pkg-resize") {
            if (!state.active || !state.pending) {
                return;
            }
            const p = state.pending;
            const frozenShift = state.frozen?.shift ?? null;
            if (state.kind === "pkg-move") {
                commitPackageLayout(
                    state.pkgId,
                    { x: p.x, y: p.y },
                    frozenShift,
                    tf("toastPackageMoved", { pkg: pkgDisplayName(state.pkgId) }),
                    false,
                    state.pins,
                    { x: state.startOv.x, y: state.startOv.y }
                );
            } else {
                // 0.11.0 §24.3 (AC-397–AC-401): inner members + automatic notes join the outside
                // pins in the SAME store update, so release keeps every captured shape in place.
                const resizePins = state.resize ? applyPackageResizeOverrides(state.resize, p) : null;
                const mergedPins: PackageDragPins | null =
                    state.pins || resizePins
                        ? {
                              packages: { ...(state.pins?.packages ?? {}), ...(resizePins?.packages ?? {}) },
                              classifiers: { ...(state.pins?.classifiers ?? {}), ...(resizePins?.classifiers ?? {}) }
                          }
                        : null;
                // 0.11.0 AC-397: the release compensation base (see commitPackageLayout). The
                // per-move preview shift is recorded on the drag state for instrumentation.
                const previewShift = frozenShift ? state.previewShift : null;
                commitPackageLayout(
                    state.pkgId,
                    { x: p.x, y: p.y, w: p.w, h: p.h },
                    frozenShift,
                    tf("toastPackageResized", { pkg: pkgDisplayName(state.pkgId), w: String(p.w), h: String(p.h) }),
                    true,
                    mergedPins,
                    undefined,
                    resizePins?.notes,
                    previewShift
                );
            }
            return;
        }
        if (state.kind === "node-resize") {
            if (!state.active || !state.pending) {
                return;
            }
            const p = state.pending;
            const classifier = classifierOf(state.nodeId);
            const lang = currentExportLang();
            const patch: { x: number; y: number; w: number; h: number } = { x: p.x, y: p.y, w: p.w, h: p.h };
            // v1.8 §17.6: resize commit → push avoidance (the active box keeps its new size; pressed
            // shapes yield). The active override and every yielded override go out together.
            const candidate = modelWithNodeResize(state.nodeId, patch);
            const result = legalizeModel(candidate, lang, [`node:${state.nodeId}`], { push: true });
            const finalActive: ClassifierLayoutOverride = result.classifiers[state.nodeId] ?? patch;
            const avoid = avoidCommitOf(result, state.nodeId, "node");
            const finalModel = withAvoidOverrides(candidate, result);
            // Scroll compensation: compare the committed layout shift with the live preview shift.
            const previewShift = computeClassLayout(model, lang, {
                nodeOverrides: {
                    [state.nodeId]: { packageId: state.packageId, x: p.x, y: p.y, w: p.w, h: p.h }
                }
            }).shift;
            const nextShift = computeClassLayout(finalModel, lang).shift;
            const extraLeft = (nextShift.x - previewShift.x) * zoom;
            const extraTop = (nextShift.y - previewShift.y) * zoom;
            const view = leaveDragView(extraLeft, extraTop);
            onCommitClassifierLayout(state.nodeId, finalActive, avoid);
            if (view && (extraLeft !== 0 || extraTop !== 0)) {
                const targetLeft = view.left + extraLeft;
                const targetTop = view.top + extraTop;
                void tick().then(() => {
                    if (view.scroller.isConnected) {
                        view.scroller.scrollLeft = targetLeft;
                        view.scroller.scrollTop = targetTop;
                    }
                });
            }
            const suffix = avoid ? avoidSuffixText(model, result.moved) : "";
            onToast(
                appendAvoidSuffix(
                    tf("toastNodeResized", { name: classifierChipName(classifier), w: String(p.w), h: String(p.h) }),
                    suffix
                )
            );
            return;
        }
        if (state.kind === "note-move") {
            // v1.5 §11.4: a click without movement only selects the note; a drag commits
            // layout.notes[noteId] = {x, y} (world coordinates) and keeps the note selected.
            if (!state.active) {
                onSelect({ type: "note", id: state.noteId });
                return;
            }
            const pending = computeNotePending(state, event.clientX, event.clientY) ?? state.pending;
            if (!pending) {
                leaveDragView();
                return;
            }
            const frozenShift = state.frozen?.shift ?? { x: 0, y: 0 };
            const nextModel: Model = {
                ...model,
                layout: {
                    ...(model.layout ?? {}),
                    notes: { ...(model.layout?.notes ?? {}), [state.noteId]: pending }
                }
            };
            const nextShift = computeClassLayout(nextModel, currentExportLang()).shift;
            const extraLeft = (nextShift.x - frozenShift.x) * zoom;
            const extraTop = (nextShift.y - frozenShift.y) * zoom;
            const view = leaveDragView(extraLeft, extraTop);
            onCommitNoteLayout(state.noteId, pending);
            onSelect({ type: "note", id: state.noteId });
            // Clamp to the new (possibly shifted) page once the committed layout has rendered.
            if (view && (extraLeft !== 0 || extraTop !== 0)) {
                const targetLeft = view.left + extraLeft;
                const targetTop = view.top + extraTop;
                void tick().then(() => {
                    if (view.scroller.isConnected) {
                        view.scroller.scrollLeft = targetLeft;
                        view.scroller.scrollTop = targetTop;
                    }
                });
            }
            return;
        }
        if (state.kind === "route-move" || state.kind === "route-point-move") {
            // v1.7 §14.2 / §14.3: a press below the 5px threshold only keeps the selection / does nothing;
            // an active drag commits the raw world waypoints (rounded / clamped in setRelationRouteOverride),
            // compensates the scroll for any shift normalization and keeps the relation selected.
            if (!state.active) {
                return;
            }
            const scale = zoom > 0 ? zoom : 1;
            const dx = (event.clientX - state.x0) / scale;
            const dy = (event.clientY - state.y0) / scale;
            let pending: RoutePoint[] | null = null;
            if (state.kind === "route-move") {
                pending = state.startCurve ? translateRouteSegment(state.startCurve, state.segment, dx, dy) : null;
            } else {
                pending = state.startWaypoints ? moveRoutePoint(state.startWaypoints, state.index, dx, dy) : null;
            }
            pending = pending ?? state.pending;
            if (!pending) {
                leaveDragView();
                return;
            }
            const frozenShift = state.frozen?.shift ?? { x: 0, y: 0 };
            const nextModel: Model = {
                ...model,
                layout: {
                    ...(model.layout ?? {}),
                    relations: { ...(model.layout?.relations ?? {}), [state.relationId]: pending }
                }
            };
            const nextShift = computeClassLayout(nextModel, currentExportLang()).shift;
            const extraLeft = (nextShift.x - frozenShift.x) * zoom;
            const extraTop = (nextShift.y - frozenShift.y) * zoom;
            const view = leaveDragView(extraLeft, extraTop);
            onCommitRelationRoute(state.relationId, pending);
            onSelect({ type: "relation", id: state.relationId });
            if (view && (extraLeft !== 0 || extraTop !== 0)) {
                const targetLeft = view.left + extraLeft;
                const targetTop = view.top + extraTop;
                void tick().then(() => {
                    if (view.scroller.isConnected) {
                        view.scroller.scrollLeft = targetLeft;
                        view.scroller.scrollTop = targetTop;
                    }
                });
            }
            return;
        }
        if (!state.active) {
            onSelect({ type: "classifier", id: state.sourceId });
            return;
        }
        if (state.kind === "node-move") {
            // Recompute the final target / override from the release event, then commit membership + position once.
            const pending = computeNodePending(state, event.clientX, event.clientY) ?? state.pending;
            if (!pending) {
                leaveDragView();
                return;
            }
            const lang = currentExportLang();
            // v1.8 §17.5: default-mode legalisation (active = the dragged node) on the candidate model
            // (new packageId + drop override). A legal landing spot is left untouched (no suffix).
            const candidate = modelWithNodeDrop(state, pending);
            const result = legalizeModel(candidate, lang, [`node:${state.sourceId}`]);
            const candidateActive: ClassifierLayoutOverride = candidate.layout?.classifiers?.[state.sourceId] ?? { x: pending.x, y: pending.y };
            const finalActive: ClassifierLayoutOverride = result.classifiers[state.sourceId] ?? candidateActive;
            const avoid = avoidCommitOf(result, state.sourceId, "node");
            const finalModel = withAvoidOverrides(candidate, result);
            const frozenShift = state.frozen?.shift ?? state.startWorld ?? { x: 0, y: 0 };
            const nextShift = computeClassLayout(finalModel, lang).shift;
            const extraLeft = (nextShift.x - frozenShift.x) * zoom;
            const extraTop = (nextShift.y - frozenShift.y) * zoom;
            const view = leaveDragView(extraLeft, extraTop);
            onDropClassifier(state.sourceId, pending.packageId, finalActive, avoid);
            // Clamp to the new (possibly wider) page once the committed layout has rendered.
            if (view && (extraLeft !== 0 || extraTop !== 0)) {
                const targetLeft = view.left + extraLeft;
                const targetTop = view.top + extraTop;
                void tick().then(() => {
                    if (view.scroller.isConnected) {
                        view.scroller.scrollLeft = targetLeft;
                        view.scroller.scrollTop = targetTop;
                    }
                });
            }
            return;
        }
        const targetId = nodeUnderPoint(event.clientX, event.clientY);
        if (!targetId) {
            // 0.10.0 §23.3.1 (B2) / §23.3.3 (B4): releasing「＋」on blank canvas opens the quick-create menu
            // at the release point (page coordinates of the fresh layout); releasing outside the canvas
            // (right panel / toolbar / other panes) keeps the existing cancel hint toast.
            const rect = svgEl?.getBoundingClientRect();
            const inside =
                !!rect &&
                rect.width > 0 &&
                rect.height > 0 &&
                event.clientX >= rect.left &&
                event.clientX <= rect.right &&
                event.clientY >= rect.top &&
                event.clientY <= rect.bottom;
            if (inside && rect) {
                const freshLayout = computeClassLayout(model, currentExportLang());
                const v = clientToViewPoint(rect, zoom, freshLayout.width, event.clientX, event.clientY);
                onOpenQuickCreateMenu?.({ sourceId: state.sourceId, clientX: event.clientX, clientY: event.clientY, vx: v.x, vy: v.y });
            } else {
                onToast(t("toastLinkBlank"));
            }
            return;
        }
        if (targetId === state.sourceId) {
            return;
        }
        const check = checkLink(state.sourceId, targetId);
        if (!check.ok) {
            onToast(tf("toastLinkFailed", { reason: check.reason ?? "" }));
            return;
        }
        onLink(state.sourceId, targetId);
    }

    function onDragCancel(): void {
        endDragListeners();
        leaveDragView();
        const wasLink = drag?.kind === "link";
        drag = null;
        if (wasLink) {
            // v1.6 §13.6: after Esc / pointercancel / a zoom interruption, re-evaluate at the last pointer position.
            lnkRelease(lnkLastPt ? { ...lnkLastPt } : null);
        }
    }

    // v0.2.0 §10.3: a zoom change interrupts an in-flight drag (source node .lnk-source, ghost line
    // and pending geometry are discarded) — mirrors the Demo v7 applyZoom behaviour.
    let lastZoom: number | undefined;
    $effect(() => {
        const current = zoom;
        if (lastZoom !== undefined && current !== lastZoom) {
            if (drag) {
                onDragCancel();
            }
            if (lnkLastPt) {
                lnkEvaluate(lnkLastPt);
            }
        }
        lastZoom = current;
    });

    // If the node behind the visible handle disappears (deleted / model replaced), drop the state.
    $effect(() => {
        const id = lnkVisibleId;
        if (id !== null && !model.classifiers.some((classifier) => classifier.id === id)) {
            lnkVisibleId = null;
            if (lnkTargetId === id) {
                lnkTargetId = null;
            }
            if (lnkPinnedId === id) {
                lnkPinnedId = null;
            }
        }
    });

    function onWindowKeyDown(event: KeyboardEvent): void {
        if (event.key === "Escape" && drag) {
            if (drag.kind === "marquee" && !drag.active) {
                return; // pending marquee (< 5px, not a drag yet): Esc keeps its normal meaning
            }
            // v1.6 §12.2: cancel the drag; the panel's window handler skips this Escape while canvasDragging.
            event.preventDefault();
            onDragCancel();
        }
    }

    // v1.6 §12.2: report whether a canvas drag is in flight (the panel resolves Esc in the spec order).
    // 0.15.0 §28.6: a pending marquee (blank press, < 5px so far) is not a drag yet — gates + Esc handling
    // start only once it activates (≥ 5px).
    const dragReported = $derived(drag !== null && (drag.kind !== "marquee" || drag.active));
    $effect(() => {
        onDraggingChange?.(dragReported);
    });

    onDestroy(() => {
        leaveDragView();
        endDragListeners();
        lnkClearShowTimer();
        lnkClearHideTimer();
    });

    // ---- SVG geometry helpers ----

    function pathD(geo: EdgeGeometry, kind: RelationKind): string {
        const points = geo.points;
        const n = points.length;
        const su = geo.startU;
        const eu = geo.endU;
        let startTrim = 0;
        let endTrim = 0;
        if (kind === "INHERITANCE" || kind === "REALIZATION") {
            endTrim = 13;
        } else if (kind === "AGGREGATION" || kind === "COMPOSITION") {
            startTrim = 16;
        }
        const first = points[0];
        const last = points[n - 1];
        const p0 = { x: first.x + su.x * startTrim, y: first.y + su.y * startTrim };
        const pn = { x: last.x - eu.x * endTrim, y: last.y - eu.y * endTrim };
        const pathPts = [p0, ...points.slice(1, n - 1), pn];
        return pathPts.map((p, i) => `${i === 0 ? "M " : "L "}${f1(p.x)} ${f1(p.y)}`).join(" ");
    }

    function trianglePoints(geo: EdgeGeometry): string {
        const last = geo.end;
        const eu = geo.endU;
        const ep = { x: -eu.y, y: eu.x };
        return `${f1(last.x)},${f1(last.y)} ${f1(last.x - eu.x * 13 + ep.x * 6.5)},${f1(last.y - eu.y * 13 + ep.y * 6.5)} ${f1(last.x - eu.x * 13 - ep.x * 6.5)},${f1(last.y - eu.y * 13 - ep.y * 6.5)}`;
    }

    function arrowPath(geo: EdgeGeometry): string {
        const last = geo.end;
        const eu = geo.endU;
        const ep = { x: -eu.y, y: eu.x };
        const ax = last.x - eu.x * 11;
        const ay = last.y - eu.y * 11;
        return `M ${f1(ax + ep.x * 5.5)} ${f1(ay + ep.y * 5.5)} L ${f1(last.x)} ${f1(last.y)} L ${f1(ax - ep.x * 5.5)} ${f1(ay - ep.y * 5.5)}`;
    }

    function diamondPoints(geo: EdgeGeometry): string {
        const first = geo.start;
        const su = geo.startU;
        const sp = { x: -su.y, y: su.x };
        const mx = first.x + su.x * 8;
        const my = first.y + su.y * 8;
        const dx2 = first.x + su.x * 16;
        const dy2 = first.y + su.y * 16;
        return `${f1(first.x)},${f1(first.y)} ${f1(mx + sp.x * 5.2)},${f1(my + sp.y * 5.2)} ${f1(dx2)},${f1(dy2)} ${f1(mx - sp.x * 5.2)},${f1(my - sp.y * 5.2)}`;
    }

    function memberStyle(parsed: ParsedMember): string {
        const style = memberFontStyle(parsed);
        return `font-style:${style.italic ? "italic" : "normal"};text-decoration:${style.underline ? "underline" : "none"};`;
    }

    function nodeTitleY(metrics: NodeMetrics, kind: "class" | "interface"): number {
        return kind === "interface" ? 32.5 : metrics.headerH / 2 + 1;
    }

    function ghostStroke(): string {
        if (drag && drag.kind === "link" && drag.hoverId && drag.hoverId !== drag.sourceId && !drag.hoverOk) {
            return UML_COLORS.danger;
        }
        return UML_COLORS.accent;
    }

    /** 0.10.0 §23.2.7 (AC-341): every multi-selected item gets the existing single-selection highlight. */
    function isMultiMember(type: ClassMultiItem["type"], id: string): boolean {
        return multiOn && (multiSelection ?? []).some((it) => it.type === type && it.id === id);
    }
    function isSelectedPkg(id: string): boolean {
        return (selection?.type === "package" && selection.id === id) || isMultiMember("package", id);
    }
    function isSelectedNode(id: string): boolean {
        return (selection?.type === "classifier" && selection.id === id) || isMultiMember("classifier", id);
    }
    function isSelectedEdge(id: string): boolean {
        return selection?.type === "relation" && selection.id === id;
    }

    function isSelectedNote(id: string): boolean {
        return (selection?.type === "note" && selection.id === id) || isMultiMember("note", id);
    }
    /** True when the item belongs to the current active selection set (multi set, or the plain single selection). */
    function isItemInActiveSelection(item: ClassMultiItem): boolean {
        if (multiOn) {
            return (multiSelection ?? []).some((it) => sameSelectionItem(it, item));
        }
        return !!selection && selection.type !== "relation" && sameSelectionItem(selection, item);
    }
    function nodeHighlight(id: string): "lnk-ok" | "lnk-bad" | null {
        if (!drag || drag.kind !== "link" || !drag.active || drag.hoverId !== id) {
            return null;
        }
        return drag.hoverOk ? "lnk-ok" : "lnk-bad";
    }
</script>

<svg
    bind:this={svgEl}
    class="uml-diagram"
    class:is-route-dragging={routeDragging}
    xmlns="http://www.w3.org/2000/svg"
    role="img"
    aria-label={t("previewAria")}
    viewBox={`0 0 ${layout.width} ${layout.height}`}
    width={Math.round(layout.width * zoom)}
    height={Math.round(layout.height * zoom)}
    style={`width:${Math.round(layout.width * zoom)}px;height:${Math.round(layout.height * zoom)}px`}
    onpointerdown={onPointerDown}
    ondragstart={(event) => event.preventDefault()}
>
    {#each layout.pkgOrder as pid (pid)}
        {@const pkgBox = layout.pkgBoxes[pid]}
        {#if pkgBox}
            <g class="uml-pkg-frame" class:is-selected={isSelectedPkg(pid)} class:is-multi={isMultiMember("package", pid)} class:drop-ok={isDropTarget(pid)} data-pkg={pid}>
                <rect
                    class="uml-pkg-box"
                    x={pkgBox.x}
                    y={pkgBox.y}
                    width={pkgBox.w}
                    height={pkgBox.h}
                    rx="6"
                    fill="rgba(255,255,255,0.55)"
                    stroke={UML_COLORS.pkgLine}
                    stroke-width="1.3"
                />
                <path
                    class="uml-pkg-tab"
                    d={`M ${f1(pkgBox.x + 1)} ${f1(pkgBox.y + CLASS_GEOM.PKG_TAB_H)} L ${f1(pkgBox.x + 1)} ${f1(pkgBox.y + 5)} Q ${f1(pkgBox.x + 1)} ${f1(pkgBox.y + 1)} ${f1(pkgBox.x + 5)} ${f1(pkgBox.y + 1)} L ${f1(pkgBox.x + pkgBox.tabW - 5)} ${f1(pkgBox.y + 1)} Q ${f1(pkgBox.x + pkgBox.tabW - 1)} ${f1(pkgBox.y + 1)} ${f1(pkgBox.x + pkgBox.tabW - 1)} ${f1(pkgBox.y + 5)} L ${f1(pkgBox.x + pkgBox.tabW - 1)} ${f1(pkgBox.y + CLASS_GEOM.PKG_TAB_H)} Z`}
                    fill={UML_COLORS.pkgTab}
                    stroke={UML_COLORS.pkgLine}
                    stroke-width="1.2"
                />
                <text
                    class="uml-pkg-tab-text"
                    x={f1(pkgBox.x + pkgBox.tabW / 2)}
                    y={f1(pkgBox.y + CLASS_GEOM.PKG_TAB_H / 2 + 0.5)}
                    text-anchor="middle"
                    dominant-baseline="central"
                    font-size="11.5"
                    font-weight="700"
                    fill={UML_COLORS.pkgText}
                >{fitText(pkgBox.tabLabel, 11.5, pkgBox.tabW - 14)}</text>
                <!-- v0.2.0 §10.9: transparent heat area over the package tab — double-click (or F2) opens inline rename. -->
                <rect
                    class="uml-name-hit"
                    data-name-hit={`pkg:${pid}`}
                    x={f1(pkgBox.x + 1)}
                    y={f1(pkgBox.y + 1)}
                    width={f1(Math.max(8, pkgBox.tabW - 2))}
                    height={f1(CLASS_GEOM.PKG_TAB_H - 1)}
                    rx="4"
                    fill="transparent"
                    pointer-events="all"
                />
            </g>
        {/if}
    {/each}

    {#each model.relations as relation (relation.id)}
        {@const geo = layout.edges[relation.id]}
        {#if geo}
            {@const labelBox = layout.labelBoxes[relation.id] ?? null}
            {@const fromMult = (relation.fromMultiplicity ?? "").trim()}
            {@const toMult = (relation.toMultiplicity ?? "").trim()}
            {@const mult = layout.multBoxes[relation.id] ?? {}}
            {@const assoc = layout.assocEdges[relation.id] ?? null}
            <g class="uml-edge-group" class:is-selected={isSelectedEdge(relation.id)} data-edge={relation.id} data-kind={relation.kind}>
                <path class="uml-edge-halo" d={pathD(geo, relation.kind)} fill="none" stroke="transparent" stroke-width={f2(14 / Math.min(1, zoom > 0 ? zoom : 1))} pointer-events="stroke" />
                <path
                    class="uml-edge-line"
                    d={pathD(geo, relation.kind)}
                    fill="none"
                    stroke={UML_COLORS.edge}
                    stroke-width="1.5"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-dasharray={isDashedRelation(relation.kind) ? "6 4" : undefined}
                />
                {#if relation.kind === "INHERITANCE" || relation.kind === "REALIZATION"}
                    <polygon points={trianglePoints(geo)} fill="#ffffff" stroke={UML_COLORS.edge} stroke-width="1.4" stroke-linejoin="round" />
                {:else if relation.kind === "DEPENDENCY" || relation.kind === "DIRECTED_ASSOCIATION"}
                    <path d={arrowPath(geo)} fill="none" stroke={UML_COLORS.edge} stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
                {:else if relation.kind === "AGGREGATION" || relation.kind === "COMPOSITION"}
                    <polygon
                        points={diamondPoints(geo)}
                        fill={relation.kind === "COMPOSITION" ? UML_COLORS.edge : "#ffffff"}
                        stroke={UML_COLORS.edge}
                        stroke-width="1.4"
                        stroke-linejoin="round"
                    />
                {/if}
                {#if labelBox && relation.label.trim() !== ""}
                    <text
                        class="uml-edge-label"
                        x={f1(labelBox.x + labelBox.w / 2)}
                        y={f1(labelBox.y + labelBox.h / 2)}
                        text-anchor="middle"
                        dominant-baseline="central"
                    >{relation.label.trim()}</text>
                {/if}
                {#if fromMult !== "" && mult.from}
                    <text class="uml-edge-mult" x={f1(mult.from.x + mult.from.w / 2)} y={f1(mult.from.y + mult.from.h / 2)} text-anchor="middle" dominant-baseline="central">{fromMult}</text>
                {/if}
                {#if toMult !== "" && mult.to}
                    <text class="uml-edge-mult" x={f1(mult.to.x + mult.to.w / 2)} y={f1(mult.to.y + mult.to.h / 2)} text-anchor="middle" dominant-baseline="central">{toMult}</text>
                {/if}
                {#if assoc}
                    <line
                        class="uml-assoc-halo"
                        x1={f1(assoc.sx)}
                        y1={f1(assoc.sy)}
                        x2={f1(assoc.ex)}
                        y2={f1(assoc.ey)}
                        stroke="transparent"
                        stroke-width="12"
                        pointer-events="stroke"
                    />
                    <line
                        class="uml-assoc-line"
                        x1={f1(assoc.sx)}
                        y1={f1(assoc.sy)}
                        x2={f1(assoc.ex)}
                        y2={f1(assoc.ey)}
                        stroke={UML_COLORS.edge}
                        stroke-width="1.5"
                        stroke-dasharray="6 4"
                        stroke-linecap="round"
                    />
                {/if}
            </g>
        {/if}
    {/each}

    {#each model.classifiers as classifier (classifier.id)}
        {@const box = layout.boxes[classifier.id]}
        {@const metrics = layout.metrics[classifier.id]}
        {#if box && metrics}
            {@const isIface = classifier.kind === "interface"}
            {@const stroke = isIface ? UML_COLORS.ifaceStroke : UML_COLORS.classStroke}
            {@const fill = isIface ? UML_COLORS.ifaceFill : UML_COLORS.classFill}
            <!-- v0.2.0 §10.3: while dragging a link from this node's ＋ handle it stays visible (.lnk-source). -->
            {@const linkSource = drag !== null && drag.kind === "link" && drag.active && drag.sourceId === classifier.id}
            {@const z = zoom > 0 ? zoom : 1}
            <g
                class="uml-node"
                class:is-selected={isSelectedNode(classifier.id)}
                class:is-multi={isMultiMember("classifier", classifier.id)}
                class:lnk-visible={!multiOn && lnkVisibleId === classifier.id}
                class:lnk-ok={nodeHighlight(classifier.id) === "lnk-ok"}
                class:lnk-bad={nodeHighlight(classifier.id) === "lnk-bad"}
                class:lnk-source={!multiOn && linkSource}
                class:iface={isIface}
                class:class={!isIface}
                data-node={classifier.id}
                data-kind={classifier.kind}
                transform={`translate(${box.x},${box.y})`}
            >
                <rect class="uml-nd-box" x="0" y="0" width={box.w} height={box.h} rx="3" fill="#ffffff" stroke={stroke} stroke-width="1.5" />
                <path
                    d={`M 1.5 3 Q 1.5 1.5 3 1.5 H ${f1(box.w - 3)} Q ${f1(box.w - 1.5)} 1.5 ${f1(box.w - 1.5)} 3 V ${metrics.headerH} H 1.5 Z`}
                    fill={fill}
                />
                <line x1="1" y1={metrics.headerH} x2={f1(box.w - 1)} y2={metrics.headerH} stroke={stroke} stroke-width="1.3" />
                {#if isIface}
                    <text x={f1(box.w / 2)} y="14.5" text-anchor="middle" dominant-baseline="central" font-size="10.5" font-weight="600" fill={UML_COLORS.ifaceDark}>«interface»</text>
                {/if}
                <text
                    x={f1(box.w / 2)}
                    y={nodeTitleY(metrics, classifier.kind)}
                    text-anchor="middle"
                    dominant-baseline="central"
                    font-size="13.5"
                    font-weight="700"
                    fill={UML_COLORS.ink}
                    font-style={!isIface && classifier.abstract ? "italic" : "normal"}
                >{fitText(metrics.name, 13.5, metrics.maxInner + 4)}</text>
                <!-- v0.2.0 §10.9: transparent heat area over the name zone (title band / interface header) → inline rename. -->
                <rect
                    class="uml-name-hit"
                    data-name-hit={`node:${classifier.id}`}
                    x="1.5"
                    y="1.5"
                    width={f1(box.w - 3)}
                    height={metrics.headerH}
                    rx="3"
                    fill="transparent"
                    pointer-events="all"
                />
                {#each metrics.attrs as attr, index (index)}
                    <text
                        x={CLASS_GEOM.NODE_PAD_X}
                        y={f1(metrics.headerH + index * CLASS_GEOM.ROW_H + CLASS_GEOM.ROW_H / 2 + 1)}
                        dominant-baseline="central"
                        font-size="11.5"
                        fill={UML_COLORS.ink}
                        style={memberStyle(attr)}
                    >{fitText(attr.display, 11.5, metrics.maxInner)}</text>
                {/each}
                <line
                    x1="1"
                    y1={metrics.headerH + metrics.attrH}
                    x2={f1(box.w - 1)}
                    y2={metrics.headerH + metrics.attrH}
                    stroke={stroke}
                    stroke-width="1.1"
                />
                {#each metrics.meths as method, index (index)}
                    <text
                        x={CLASS_GEOM.NODE_PAD_X}
                        y={f1(metrics.headerH + metrics.attrH + index * CLASS_GEOM.ROW_H + CLASS_GEOM.ROW_H / 2 + 1)}
                        dominant-baseline="central"
                        font-size="11.5"
                        fill={UML_COLORS.ink}
                        style={memberStyle(method)}
                    >{fitText(method.display, 11.5, metrics.maxInner)}</text>
                {/each}
                <!-- v0.2.0 §10.11: transparent heat areas over the attribute / method sections (drawn above the member
                     text, below the ＋ handle and handles) — double-click adds an inline row at the end of that section. -->
                <rect
                    class="uml-member-hit"
                    data-member-hit={`node:${classifier.id}|attributes`}
                    x="1.5"
                    y={f1(metrics.headerH + 1.5)}
                    width={f1(box.w - 3)}
                    height={f1(Math.max(4, metrics.attrH - 0.5))}
                    fill="transparent"
                    pointer-events="all"
                />
                <rect
                    class="uml-member-hit"
                    data-member-hit={`node:${classifier.id}|methods`}
                    x="1.5"
                    y={f1(metrics.headerH + metrics.attrH + 1)}
                    width={f1(box.w - 3)}
                    height={f1(Math.max(6, box.h - metrics.headerH - metrics.attrH - 2.5))}
                    fill="transparent"
                    pointer-events="all"
                />
                <!-- v0.2.0 §10.3 / §10.10; v1.6 §13.3: the ＋ handle sits on the right edge at the title-band center line, leaving the right-edge midpoint free for the e resize handle. Visible circle (8.5px), cross (3.8px) and strokes are screen-constant (÷ zoom). -->
                <g class="uml-lnk-dot" transform={`translate(${box.w},${f1(metrics.headerH / 2)})`} aria-hidden="true">
                    <circle r={f2(LNK.VIS_R / z)} fill="#ffffff" stroke={UML_COLORS.accent} stroke-width={f2(1.6 / z)} />
                    <path
                        d={`M${f2(-3.8 / z)} 0H${f2(3.8 / z)}M0 ${f2(-3.8 / z)}V${f2(3.8 / z)}`}
                        stroke={UML_COLORS.accent}
                        stroke-width={f2(1.7 / z)}
                        stroke-linecap="round"
                    />
                </g>
            </g>
        {/if}
    {/each}

    {#if pkgHandles}
        <g class="uml-pkg-handles" data-pkg-handles={pkgHandles.id}>
            {#each pkgHandles.dirs as h (h.dir)}
                <g class="uml-pkg-handle" data-pkg-handle={h.dir} style={`cursor:${h.cursor}`}>
                    <rect
                        data-role="handle-hit"
                        x={f1(h.x - pkgHandles.hit / 2)}
                        y={f1(h.y - pkgHandles.hit / 2)}
                        width={f1(pkgHandles.hit)}
                        height={f1(pkgHandles.hit)}
                        fill="transparent"
                    />
                    <rect
                        data-role="handle-dot"
                        class="uml-pkg-handle-dot"
                        x={f1(h.x - pkgHandles.size / 2)}
                        y={f1(h.y - pkgHandles.size / 2)}
                        width={f1(pkgHandles.size)}
                        height={f1(pkgHandles.size)}
                        rx="1.5"
                        fill="#ffffff"
                        stroke={UML_COLORS.accent}
                        stroke-width={f1(1.4 / Math.max(0.5, zoom) + 0.6)}
                    />
                </g>
            {/each}
        </g>
    {/if}

    {#if nodeHandles}
        <g class="uml-pkg-handles uml-node-handles" data-node-handles={nodeHandles.id}>
            {#each nodeHandles.dirs as h (h.dir)}
                <g class="uml-pkg-handle uml-node-handle" data-node-handle={h.dir} style={`cursor:${h.cursor}`}>
                    <rect
                        data-role="handle-hit"
                        x={f1(h.x - nodeHandles.hit / 2)}
                        y={f1(h.y - nodeHandles.hit / 2)}
                        width={f1(nodeHandles.hit)}
                        height={f1(nodeHandles.hit)}
                        fill="transparent"
                    />
                    <rect
                        data-role="handle-dot"
                        class="uml-pkg-handle-dot uml-node-handle-dot"
                        x={f1(h.x - nodeHandles.size / 2)}
                        y={f1(h.y - nodeHandles.size / 2)}
                        width={f1(nodeHandles.size)}
                        height={f1(nodeHandles.size)}
                        rx="1.5"
                        fill="#ffffff"
                        stroke={UML_COLORS.accent}
                        stroke-width={f1(1.4 / Math.max(0.5, zoom) + 0.6)}
                    />
                </g>
            {/each}
        </g>
    {/if}

    <!-- v1.6 §13.4: ＋ transparent hit circles (screen-constant radius 12px ÷ zoom) — above the resize
         handles and below the notes layer. Enabled only while the node's handle is shown (.is-on) or on
         no-hover devices for the selected node (.is-sel → CSS pointer-events all). -->
    <g class="uml-lnk-hit-layer">
        {#each model.classifiers as classifier (classifier.id)}
            {@const box = layout.boxes[classifier.id]}
            {@const metrics = layout.metrics[classifier.id]}
            {#if box && metrics}
                <circle
                    class="uml-lnk-hit"
                    class:is-on={!multiOn && lnkVisibleId === classifier.id}
                    class:is-sel={!multiOn && isSelectedNode(classifier.id)}
                    data-lnk-hit={classifier.id}
                    cx={f1(box.x + box.w)}
                    cy={f1(box.y + metrics.headerH / 2)}
                    r={f2(LNK.HIT_R / (zoom > 0 ? zoom : 1))}
                    fill="transparent"
                />
            {/if}
        {/each}
    </g>

    <!-- v1.7 §14.3 / §14.6: waypoint handles — only for a selected relation with a manual route (or while a
         route drag is in flight, rendered from the pending waypoints). Visible circle r 4px / transparent
         hit r 10px, screen-constant (÷ zoom); layer above the ＋ hit layer and below the notes layer. -->
    {#if routeHandles}
        {@const rz = zoom > 0 ? zoom : 1}
        <g class="uml-route-handles route-handles" data-route-handles={routeHandles.id}>
            {#each routeHandles.points as point, index (index)}
                <g
                    class="uml-route-handle"
                    class:is-dragging={routeHandles.draggingIndex === index}
                    data-route-point={`${routeHandles.id}:${index}`}
                    style="cursor:move"
                >
                    <circle class="route-hit" cx={f1(point.x)} cy={f1(point.y)} r={f2(10 / rz)} fill="transparent" />
                    <circle class="route-dot" cx={f1(point.x)} cy={f1(point.y)} r={f2(4 / rz)} stroke-width={f2(1.4 / rz)} pointer-events="none" />
                </g>
            {/each}
        </g>
    {/if}

    {#if drag && drag.kind === "link" && drag.active}
        {@const center = nodeCenter(drag.sourceId)}
        <g class="uml-ghost" pointer-events="none" data-testid="link-ghost">
            <line
                x1={f1(center.x)}
                y1={f1(center.y)}
                x2={f1(drag.gx)}
                y2={f1(drag.gy)}
                stroke={ghostStroke()}
                stroke-width="1.8"
                stroke-dasharray="5 4"
                stroke-linecap="round"
            />
            <circle cx={f1(drag.gx)} cy={f1(drag.gy)} r="4" fill={ghostStroke()} />
        </g>
    {/if}

    {#if drag && drag.kind === "node-move" && drag.active && drag.pending}
        {@const chip = dragChip(drag)}
        <g class="uml-node-chip" data-testid="node-chip" data-kind={chip.kind} pointer-events="none">
            <rect data-role="chip-bg" x={f1(chip.x)} y={f1(chip.y)} width={chip.w} height={chip.h} rx="6" fill={chip.bg} />
            <text
                data-role="chip-text"
                x={f1(chip.x + chip.w / 2)}
                y={f1(chip.y + chip.h / 2 + 0.5)}
                text-anchor="middle"
                dominant-baseline="central"
                font-size="11.5"
                font-weight="600"
                fill="#ffffff">{chip.text}</text
            >
        </g>
    {/if}

    <!-- 0.10.0 §23.2.2 (A5): group drag — only the pressed item shows the ownership chip (class / interface). -->
    {#if drag && drag.kind === "group-move" && drag.active}
        {@const gchip = groupMoveChip(drag)}
        {#if gchip}
            <g class="uml-node-chip" data-testid="group-chip" data-kind={gchip.kind} pointer-events="none">
                <rect data-role="chip-bg" x={f1(gchip.x)} y={f1(gchip.y)} width={gchip.w} height={gchip.h} rx="6" fill={gchip.bg} />
                <text
                    data-role="chip-text"
                    x={f1(gchip.x + gchip.w / 2)}
                    y={f1(gchip.y + gchip.h / 2 + 0.5)}
                    text-anchor="middle"
                    dominant-baseline="central"
                    font-size="11.5"
                    font-weight="600"
                    fill="#ffffff">{gchip.text}</text
                >
            </g>
        {/if}
    {/if}

    <!-- v1.5 §11.2: notes layer — topmost SVG layer (after the handles). Dashed links are drawn
         first (a 10px transparent hit area + the visible purple dashed line), then every note label
         box (rx=4 rounded rect + one <tspan> per pre-wrapped line). -->
    {#each model.notes ?? [] as note (note.id)}
        {@const link = layout.noteEdges[note.id]}
        {#if link}
            <path
                class="uml-note-link-halo"
                data-note-link={note.id}
                d={`M ${f1(link.sx)} ${f1(link.sy)} L ${f1(link.ex)} ${f1(link.ey)}`}
                fill="none"
                stroke="transparent"
                stroke-width="10"
                pointer-events="stroke"
            />
            <path
                class="uml-note-link"
                data-note-link-line={note.id}
                d={`M ${f1(link.sx)} ${f1(link.sy)} L ${f1(link.ex)} ${f1(link.ey)}`}
                fill="none"
                stroke={isSelectedNote(note.id) ? UML_COLORS.accent : UML_COLORS.noteLink}
                stroke-width="1.2"
                stroke-dasharray="4 3"
                stroke-linecap="round"
                pointer-events="none"
            />
        {/if}
    {/each}
    {#each model.notes ?? [] as note (note.id)}
        {@const box = layout.noteBoxes[note.id]}
        {@const lines = layout.noteLines[note.id] ?? []}
        {#if box}
            <g class="uml-note" class:is-selected={isSelectedNote(note.id)} class:is-multi={isMultiMember("note", note.id)} data-note={note.id}>
                <rect
                    class="uml-note-box"
                    x={f1(box.x)}
                    y={f1(box.y)}
                    width={f1(box.w)}
                    height={f1(box.h)}
                    rx="4"
                    fill={UML_COLORS.noteFill}
                    stroke={isSelectedNote(note.id) ? UML_COLORS.accent : UML_COLORS.noteStroke}
                    stroke-width={isSelectedNote(note.id) ? "2" : "1.2"}
                />
                <text
                    class="uml-note-text"
                    font-size={NOTE_GEOM.FS}
                    fill={UML_COLORS.noteText}
                    dominant-baseline="central"
                    pointer-events="none"
                >
                    {#each lines as line, index (index)}
                        <tspan x={f1(box.x + NOTE_GEOM.PAD_X)} y={f1(box.y + NOTE_GEOM.PAD_Y + index * NOTE_GEOM.LINE_H + NOTE_GEOM.LINE_H / 2)}>{line}</tspan>
                    {/each}
                </text>
            </g>
        {/if}
    {/each}
    {#if marqueeRect}
        <rect
            class="uml-marquee"
            x={f1(marqueeRect.x)}
            y={f1(marqueeRect.y)}
            width={f1(marqueeRect.w)}
            height={f1(marqueeRect.h)}
            pointer-events="none"
        />
    {/if}
</svg>

<svelte:window onkeydown={onWindowKeyDown} />
