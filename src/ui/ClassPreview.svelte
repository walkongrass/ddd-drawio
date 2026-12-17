<script lang="ts">
    import { onDestroy, tick } from "svelte";
    import { currentExportLang, isEnglish, t, tf } from "@/i18n";
    import {
        CLASS_GEOM,
        UML_COLORS,
        computeClassLayout,
        fitText,
        isDashedRelation,
        type Box,
        type EdgeGeometry,
        type FrozenLayoutFrame,
        type FrozenRootSnapshot,
        type NodeLayoutOverride,
        type NodeMetrics
    } from "@/model/drawio/classLayout";
    import { estTextWidth } from "@/model/drawio/textMetrics";
    import { findClassifier, findPackage, type Selection } from "@/model/uml/operations";
    import { memberFontStyle, type ParsedMember } from "@/model/uml/parseMember";
    import type { Classifier, ClassifierLayoutOverride, Model, ModelLayout, PackageLayoutOverride, RelationKind } from "@/model/uml/types";
    import { duplicateRelationMessage, findDuplicateRelation, relationEndpointError } from "@/model/uml/validate";
    import { packageTreeName } from "./display";
    import { localizeReason } from "./reasonI18n";
    import { clientToViewPoint } from "./zoom";

    let {
        model,
        selection,
        interactive,
        onSelect,
        onLink,
        onDropClassifier,
        onCommitPackageLayout,
        onToast,
        zoom = 1
    }: {
        model: Model;
        selection: Selection | null;
        interactive: boolean;
        onSelect: (selection: Selection | null) => void;
        onLink: (fromId: string, toId: string) => void;
        /** Node body drop (v1.3): effective package ownership + manual position (relative to the target package frame, or world coords when unassigned). */
        onDropClassifier: (id: string, packageId: string | null, position: ClassifierLayoutOverride) => void;
        onCommitPackageLayout: (id: string, patch: PackageLayoutOverride) => void;
        onToast: (message: string) => void;
        /** Pure view zoom factor (1 = 100%); never persisted or exported. */
        zoom?: number;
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
        parentW: number;
        parentH: number;
        pending: PendingGeometry | null;
        frozen: FrozenLayoutFrame | null;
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
        parentW: number;
        parentH: number;
        minW: number;
        minH: number;
        pending: PendingGeometry | null;
        frozen: FrozenLayoutFrame | null;
    }
    type DragState = LinkDragState | NodeMoveDragState | PkgMoveDragState | PkgResizeDragState;
    let drag = $state<DragState | null>(null);

    /** Drag previews feed transient overrides (and a frozen frame) to the shared layout engine. */
    const layout = $derived.by(() => {
        const lang = currentExportLang();
        if (drag && drag.active) {
            if ((drag.kind === "pkg-move" || drag.kind === "pkg-resize") && drag.pending) {
                return computeClassLayout(model, lang, {
                    overrides: { [drag.pkgId]: drag.pending },
                    frozen: drag.frozen ?? undefined
                });
            }
            if (drag.kind === "node-move" && drag.pending) {
                return computeClassLayout(model, lang, {
                    frozen: drag.frozen ?? undefined,
                    nodeOverrides: { [drag.sourceId]: drag.pending }
                });
            }
        }
        return computeClassLayout(model, lang);
    });

    function f1(n: number): string {
        return (Math.round(n * 10) / 10).toString();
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
        const under = document.elementFromPoint(clientX, clientY);
        const hit = under && typeof under.closest === "function" ? under.closest("[data-node]") : null;
        return hit ? hit.getAttribute("data-node") : null;
    }

    // ---- Drag-to-move-a-node-into/out-of-a-package helpers (spec v1.2 §2.5) ----

    function classifierOf(id: string): Classifier | undefined {
        return model.classifiers.find((item) => item.id === id);
    }

    function pkgDisplayName(pid: string): string {
        const pkg = findPackage(model, pid);
        return pkg ? packageTreeName(pkg) : t("unnamedPackage");
    }

    function pkgDepth(pid: string): number {
        let depth = 0;
        let current = findPackage(model, pid);
        let guard = 0;
        while (current && current.parentId && guard < 50) {
            depth += 1;
            current = findPackage(model, current.parentId);
            guard += 1;
        }
        return depth;
    }

    /** Geometric hit test: the innermost package whose frame contains the view point (or null = outside). */
    function pkgAtPoint(pt: { x: number; y: number }): string | null {
        let best: string | null = null;
        let bestDepth = -1;
        let bestArea = Infinity;
        for (const pkg of model.packages) {
            const box = layout.pkgBoxes[pkg.id];
            if (!box) {
                continue;
            }
            if (pt.x < box.x || pt.x > box.x + box.w || pt.y < box.y || pt.y > box.y + box.h) {
                continue;
            }
            const depth = pkgDepth(pkg.id);
            const area = box.w * box.h;
            if (depth > bestDepth || (depth === bestDepth && area < bestArea)) {
                best = pkg.id;
                bestDepth = depth;
                bestArea = area;
            }
        }
        return best;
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

    function packageStartGeometry(pkgId: string): { startOv: PendingGeometry; parentId: string | null; parentW: number; parentH: number } | null {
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
            parentId: pkg.parentId,
            parentW: parentBox?.w ?? 0,
            parentH: parentBox?.h ?? 0
        };
    }

    /** Drag-start frozen frame for a root package: other roots, unassigned boxes, shift and page size stay fixed. */
    function makeFrozenFrame(pkgId: string): FrozenLayoutFrame | null {
        const pkg = findPackage(model, pkgId);
        if (!pkg || pkg.parentId !== null) {
            return null;
        }
        const sh = layout.shift;
        const roots: Record<string, FrozenRootSnapshot> = {};
        for (const p of model.packages) {
            if (p.parentId !== null) {
                continue;
            }
            const b = layout.pkgBoxes[p.id];
            if (b) {
                roots[p.id] = { x: Math.round(b.x - sh.x), y: Math.round(b.y - sh.y), w: b.w, h: b.h };
            }
        }
        const boxes: Record<string, { x: number; y: number; w: number; h: number }> = {};
        for (const c of model.classifiers) {
            if (c.packageId !== null) {
                continue;
            }
            const b = layout.boxes[c.id];
            if (b) {
                boxes[c.id] = { x: b.x - sh.x, y: b.y - sh.y, w: b.w, h: b.h };
            }
        }
        return { roots, boxes, shift: { x: sh.x, y: sh.y }, minWidth: layout.width, minHeight: layout.height };
    }

    /**
     * Drag-start full-scene frozen frame for a node drag (spec v1.3 §2.9 / §5.7): every package frame
     * (root + nested) and every other node keep their drag-start world boxes; only the dragged node moves.
     */
    function makeNodeFrozenFrame(sourceId: string): FrozenLayoutFrame {
        const sh = layout.shift;
        const roots: Record<string, FrozenRootSnapshot> = {};
        const packages: Record<string, FrozenRootSnapshot> = {};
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
        const target = pkgAtPoint(view);
        state.targetPkgId = target;
        const w = state.startBox.w;
        const h = state.startBox.h;
        if (target !== null) {
            const tb = state.frozen.packages?.[target];
            if (tb) {
                const padTop = CLASS_GEOM.PKG_TAB_H + CLASS_GEOM.PKG_PAD_TOP;
                const minX = CLASS_GEOM.PKG_PAD;
                const maxX = Math.max(minX, tb.w - CLASS_GEOM.PKG_PAD - w);
                const minY = padTop;
                const maxY = Math.max(minY, tb.h - CLASS_GEOM.PKG_PAD - h);
                const relX = Math.max(minX, Math.min(maxX, Math.round(topLeftWorld.x - tb.x)));
                const relY = Math.max(minY, Math.min(maxY, Math.round(topLeftWorld.y - tb.y)));
                return { packageId: target, x: relX, y: relY };
            }
        }
        const cl = (v: number): number => Math.max(-100000, Math.min(100000, Math.round(v)));
        return { packageId: null, x: cl(topLeftWorld.x), y: cl(topLeftWorld.y) };
    }

    /** Model as it will look after the drop; used only to compute the committed normalization shift for scroll compensation. */
    function modelWithNodeDrop(state: NodeMoveDragState, pending: NodeLayoutOverride): Model {
        const classifiers = model.classifiers.map((c) => (c.id === state.sourceId ? { ...c, packageId: pending.packageId } : c));
        const classifiersLayout = { ...(model.layout?.classifiers ?? {}), [state.sourceId]: { x: pending.x, y: pending.y } };
        const nextLayout: ModelLayout = { ...(model.layout ?? {}), classifiers: classifiersLayout };
        return { ...model, classifiers, layout: nextLayout };
    }

    function computeMovePending(state: PkgMoveDragState, dx: number, dy: number): PendingGeometry {
        const o = state.startOv;
        const w = o.w;
        const h = o.h;
        if (state.parentId !== null) {
            const minX = CLASS_GEOM.PKG_PAD;
            const maxX = Math.max(minX, state.parentW - CLASS_GEOM.PKG_PAD - w);
            const minY = CLASS_GEOM.PKG_TAB_H + CLASS_GEOM.PKG_PAD_TOP;
            const maxY = Math.max(minY, state.parentH - CLASS_GEOM.PKG_PAD - h);
            return {
                x: Math.max(minX, Math.min(maxX, Math.round(o.x + dx))),
                y: Math.max(minY, Math.min(maxY, Math.round(o.y + dy))),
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
        if (state.dir.includes("e")) {
            const maxW = nested ? Math.max(minW, state.parentW - CLASS_GEOM.PKG_PAD - x) : 4000;
            w = Math.max(minW, Math.min(maxW, o.w + dx));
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
            const maxH = nested ? Math.max(minH, state.parentH - CLASS_GEOM.PKG_PAD - y) : 4000;
            h = Math.max(minH, Math.min(maxH, o.h + dy));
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

    function nextShiftAfterPatch(pkgId: string, patch: PackageLayoutOverride): { x: number; y: number } {
        const prev = model.layout?.packages?.[pkgId] ?? {};
        const merged: PackageLayoutOverride = { ...prev };
        for (const key of ["x", "y", "w", "h"] as const) {
            const value = patch[key];
            if (typeof value === "number" && Number.isFinite(value)) {
                merged[key] = Math.round(value);
            }
        }
        const nextModel: Model = { ...model, layout: { packages: { ...(model.layout?.packages ?? {}), [pkgId]: merged } } };
        return computeClassLayout(nextModel, currentExportLang()).shift;
    }

    function commitPackageLayout(pkgId: string, patch: PackageLayoutOverride, frozenShift: { x: number; y: number } | null, toastText: string): void {
        const nextShift = frozenShift ? nextShiftAfterPatch(pkgId, patch) : null;
        // After a root drag the normalized layout may shift the whole diagram; compensate the scroll once.
        const extraLeft = frozenShift && nextShift ? (nextShift.x - frozenShift.x) * zoom : 0;
        const extraTop = frozenShift && nextShift ? (nextShift.y - frozenShift.y) * zoom : 0;
        const view = leaveDragView(extraLeft, extraTop);
        onCommitPackageLayout(pkgId, patch);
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
        if (toastText !== "") {
            onToast(toastText);
        }
    }

    const pkgHandles = $derived.by(() => {
        if (selection?.type !== "package") {
            return null;
        }
        const b = layout.pkgBoxes[selection.id];
        if (!b) {
            return null;
        }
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
        return { id: selection.id, size, hit, dirs };
    });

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

    function onPointerDown(event: PointerEvent): void {
        if (event.button !== 0 || !interactive) {
            return;
        }
        const target = event.target as Element | null;
        const closest = (selector: string): Element | null =>
            target && typeof target.closest === "function" ? target.closest(selector) : null;
        if (drag) {
            endDragListeners();
            leaveDragView();
            drag = null;
        }
        const handleEl = closest("[data-pkg-handle]");
        if (handleEl && pkgHandles) {
            const dir = handleEl.getAttribute("data-pkg-handle") ?? "";
            const geo = packageStartGeometry(pkgHandles.id);
            if (geo && dir !== "") {
                const natural = layout.pkgNatural[pkgHandles.id] ?? { w: geo.startOv.w, h: geo.startOv.h };
                drag = {
                    kind: "pkg-resize",
                    pkgId: pkgHandles.id,
                    dir,
                    x0: event.clientX,
                    y0: event.clientY,
                    active: false,
                    startOv: geo.startOv,
                    parentId: geo.parentId,
                    parentW: geo.parentW,
                    parentH: geo.parentH,
                    minW: natural.w,
                    minH: natural.h,
                    pending: null,
                    frozen: makeFrozenFrame(pkgHandles.id)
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
                // Right-edge ＋ handle → relation link drag.
                drag = { kind: "link", sourceId, x0: event.clientX, y0: event.clientY, active: false, gx: 0, gy: 0, hoverId: null, hoverOk: false };
            } else {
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
            }
            window.addEventListener("pointermove", onDragMove);
            window.addEventListener("pointerup", onDragUp);
            window.addEventListener("pointercancel", onDragCancel);
            event.preventDefault();
            return;
        }
        const edgeEl = closest("[data-edge]");
        if (edgeEl) {
            onSelect({ type: "relation", id: edgeEl.getAttribute("data-edge") ?? "" });
            return;
        }
        const pkgEl = closest("[data-pkg]");
        if (pkgEl) {
            const pid = pkgEl.getAttribute("data-pkg") ?? "";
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
                    parentW: geo.parentW,
                    parentH: geo.parentH,
                    pending: null,
                    frozen: makeFrozenFrame(pid)
                };
                window.addEventListener("pointermove", onDragMove);
                window.addEventListener("pointerup", onDragUp);
                window.addEventListener("pointercancel", onDragCancel);
                event.preventDefault();
            }
            return;
        }
        onSelect(null);
    }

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
        }
    }

    function onDragUp(event: PointerEvent): void {
        if (!drag) {
            return;
        }
        endDragListeners();
        const state = drag;
        drag = null;
        if (state.kind === "pkg-move" || state.kind === "pkg-resize") {
            if (!state.active || !state.pending) {
                return;
            }
            const p = state.pending;
            const frozenShift = state.frozen?.shift ?? null;
            if (state.kind === "pkg-move") {
                commitPackageLayout(state.pkgId, { x: p.x, y: p.y }, frozenShift, tf("toastPackageMoved", { pkg: pkgDisplayName(state.pkgId) }));
            } else {
                commitPackageLayout(
                    state.pkgId,
                    { x: p.x, y: p.y, w: p.w, h: p.h },
                    frozenShift,
                    tf("toastPackageResized", { pkg: pkgDisplayName(state.pkgId), w: String(p.w), h: String(p.h) })
                );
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
            const frozenShift = state.frozen?.shift ?? state.startWorld ?? { x: 0, y: 0 };
            const nextShift = computeClassLayout(modelWithNodeDrop(state, pending), currentExportLang()).shift;
            const extraLeft = (nextShift.x - frozenShift.x) * zoom;
            const extraTop = (nextShift.y - frozenShift.y) * zoom;
            const view = leaveDragView(extraLeft, extraTop);
            onDropClassifier(state.sourceId, pending.packageId, { x: pending.x, y: pending.y });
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
            onToast(t("toastLinkBlank"));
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
        drag = null;
    }

    function onWindowKeyDown(event: KeyboardEvent): void {
        if (event.key === "Escape" && drag) {
            onDragCancel();
        }
    }

    onDestroy(() => {
        leaveDragView();
        endDragListeners();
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

    function isSelectedPkg(id: string): boolean {
        return selection?.type === "package" && selection.id === id;
    }
    function isSelectedNode(id: string): boolean {
        return selection?.type === "classifier" && selection.id === id;
    }
    function isSelectedEdge(id: string): boolean {
        return selection?.type === "relation" && selection.id === id;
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
            <g class="uml-pkg-frame" class:is-selected={isSelectedPkg(pid)} class:drop-ok={isDropTarget(pid)} data-pkg={pid}>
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
                    x={f1(pkgBox.x + pkgBox.tabW / 2)}
                    y={f1(pkgBox.y + CLASS_GEOM.PKG_TAB_H / 2 + 0.5)}
                    text-anchor="middle"
                    dominant-baseline="central"
                    font-size="11.5"
                    font-weight="700"
                    fill={UML_COLORS.pkgText}
                >{fitText(pkgBox.tabLabel, 11.5, pkgBox.tabW - 14)}</text>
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
                <path class="uml-edge-halo" d={pathD(geo, relation.kind)} fill="none" stroke="transparent" stroke-width="14" pointer-events="stroke" />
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
            <g
                class="uml-node"
                class:is-selected={isSelectedNode(classifier.id)}
                class:lnk-ok={nodeHighlight(classifier.id) === "lnk-ok"}
                class:lnk-bad={nodeHighlight(classifier.id) === "lnk-bad"}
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
                <g class="uml-lnk-dot" transform={`translate(${box.w},${f1(box.h / 2)})`} aria-hidden="true">
                    <circle r="8.5" fill="#ffffff" stroke={UML_COLORS.accent} stroke-width="1.6" />
                    <path d="M-3.8 0H3.8M0 -3.8V3.8" stroke={UML_COLORS.accent} stroke-width="1.7" stroke-linecap="round" />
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
</svg>

<svelte:window onkeydown={onWindowKeyDown} />
