<script lang="ts">
    import { onMount, tick, untrack } from "svelte";
    import { isEnglish, t, tf } from "@/i18n";
    import {
        UC_COLORS,
        UC_GEOM,
        computeUseCaseLayout,
        fitUseCaseName,
        ucBoundaryNaturalSize,
        type UseCaseEdgeGeometry,
        type UseCaseLabelBox,
        type UseCaseLayoutInfo,
        type UseCaseLiveOverride
    } from "@/model/drawio/useCaseLayout";
    import {
        useCaseDisplayName,
        useCaseKindsFor,
        useCaseLinkCandidate,
        useCaseNodeKind,
        type UseCaseNodeKind
    } from "@/model/uml/useCase";
    import { applyUcGroupMove, snapshotUcGroupMove, type UcGroupStart } from "@/model/drawio/groupMove";
    import {
        sameSelectionItem,
        toggleMultiSelection,
        ucMultiItemOf,
        type UcMultiItem
    } from "@/model/uml/multiSelection";
    import type {
        ActorNode,
        Model,
        SystemBoundary,
        UseCaseBoundaryLayoutOverride,
        UseCaseDiagram,
        UseCaseNode,
        UseCaseRelation
    } from "@/model/uml/types";
    import { actorTreeName, boundaryTreeName, useCaseTreeName } from "@/ui/display";
    import { localizeReason } from "@/ui/reasonI18n";
    import { clientToViewPoint, computePaper } from "@/ui/zoom";
    import { applyMarquee, normalizeRect, ucMarqueeItems } from "@/model/uml/marquee";

    export type UcSelection = { type: "actor" | "usecase" | "boundary" | "relation"; id: string };
    export type UcRenameType = "actor" | "usecase" | "boundary";
    export type UcBoundaryHandleDir = "e" | "s" | "se" | "w" | "n" | "sw" | "ne" | "nw";

    export interface UcMoveCommit {
        type: "actor" | "usecase";
        id: string;
        x: number;
        y: number;
        /** Boundary id after the drop (use cases only; null = unassigned). */
        targetBoundaryId: string | null;
        startBoundaryId: string | null;
    }

    export interface UcLinkCreated {
        kind: "ASSOCIATION" | "GENERALIZATION" | "INCLUDE";
        fromId: string;
        toId: string;
    }

    /**
     * Boundary drag / resize release (v1.12 §21.3.4 / §21.3.5; task #109 D2 emits, #110 D3 commits).
     * `x` / `y` are the new world-coordinate override origin (rounded, clamped ±50000); `w` / `h`
     * are the manual size on resize and the preserved existing size on move (undefined = none).
     * `startLayout` is the drag-start layout snapshot (page boxes + shift) — the commit layer
     * derives the pins of the other automatic shapes (and the manual member delta) from it.
     */
    export interface UcBoundaryCommit {
        kind: "move" | "resize";
        id: string;
        x: number;
        y: number;
        w?: number;
        h?: number;
        startLayout: UseCaseLayoutInfo;
    }

    let {
        useCase,
        selection,
        zoom,
        interactive,
        onSelect,
        onMoveCommit,
        onLinkCreated,
        onOpenCreateMenu,
        onOpenKindPicker,
        onToast,
        onRenameCommit,
        onDraggingChange,
        onBoundaryCommit,
        multiSelection = null,
        onMultiChange,
        onGroupMoveCommit,
        onMarqueeChange,
        onMarqueeStart,
        areaW = 0,
        areaH = 0
    }: {
        useCase: UseCaseDiagram;
        selection: UcSelection | null;
        zoom: number;
        /** 0.14.0 §27.2: measured canvas area (scrollEl.clientWidth / clientHeight); 0 = unmeasured → bare layout. */
        areaW?: number;
        areaH?: number;
        interactive: boolean;
        onSelect: (next: UcSelection | null) => void;
        onMoveCommit: (commit: UcMoveCommit) => void;
        onLinkCreated: (link: UcLinkCreated) => void;
        onOpenCreateMenu: (menu: { clientX: number; clientY: number; vx: number; vy: number; boundaryId: string | null }) => void;
        onOpenKindPicker: (pick: { relationId: string; clientX: number; clientY: number }) => void;
        onToast: (message: string, ms?: number) => void;
        onRenameCommit: (type: UcRenameType, id: string, name: string) => void;
        onDraggingChange?: (dragging: boolean) => void;
        onBoundaryCommit?: (commit: UcBoundaryCommit) => void;
        /** 0.10.0 §23.2.1: active use case multi-selection (ordered, ≥ 2 entries, synced with the primary selection). */
        multiSelection?: UcMultiItem[] | null;
        /** 0.10.0 §23.2.2: Shift+click toggle result (primary selection + multi set) written to the panel state. */
        onMultiChange?: (next: { selection: UcMultiItem | null; multi: UcMultiItem[] | null }) => void;
        /** 0.10.0 §23.2.4–§23.2.5: group drag release → commit the whole group at the delta (panel does store.update + toast). */
        onGroupMoveCommit?: (items: UcMultiItem[], delta: { dx: number; dy: number }) => void;
        /** 0.15.0 §28.6: marquee release result (primary selection + multi set) written to the panel state. */
        onMarqueeChange?: (next: { selection: UcMultiItem | null; multi: UcMultiItem[] | null }) => void;
        /** 0.15.0 §28.6 (AC-544): a marquee activated (≥ 5px) → the panel clears the blank double-click timer. */
        onMarqueeStart?: () => void;
    } = $props();

    const english = isEnglish();
    const RENAME_MAX = 40;
    /** v1.12 §21.2 (A1/A2): hover intent 90ms, hide grace 400ms, fade 120ms (CSS); visible r 8.5px / hit r 12px screen-constant. */
    const LNK = { SHOW_MS: 90, HIDE_MS: 400, VIS_R: 8.5, HIT_R: 12 } as const;
    /** Upper bound of a manual boundary size (v1.12 §21.3.5 / §21.4). */
    const BOUNDARY_SIZE_MAX = 4000;
    const COORD_LIMIT = 50000;

    type MoveChip = { label: string; cls: "same" | "in" | "out" };

    interface MoveDrag {
        kind: "uc-move";
        type: "actor" | "usecase";
        id: string;
        x0: number;
        y0: number;
        active: boolean;
        startRaw: { x: number; y: number };
        pending: { x: number; y: number } | null;
        startBoundaryId: string | null;
        frozenBoundaryBoxes: Record<string, { x: number; y: number; w: number; h: number }>;
        dropTarget: string | null;
        /** v1.12 §21.3.2 (B2): target boundary under the pointer when it differs from the start boundary. */
        hlBoundary: string | null;
        chip: MoveChip | null;
    }

    interface LinkDrag {
        kind: "uc-link";
        srcKind: UseCaseNodeKind;
        sourceId: string;
        x0: number;
        y0: number;
        active: boolean;
        cur: { x: number; y: number } | null;
        target: { kind: UseCaseNodeKind; id: string } | null;
        valid: boolean | null;
        /** v1.12 §21.2.3 (A3): hovered target + legality → lnk-ok / lnk-bad highlight. */
        hover: { kind: UseCaseNodeKind; id: string; ok: boolean } | null;
    }

    interface BoundaryMoveDrag {
        kind: "uc-bnd-move";
        id: string;
        x0: number;
        y0: number;
        active: boolean;
        startRaw: { x: number; y: number };
        startW: number;
        startH: number;
        startOv: UseCaseBoundaryLayoutOverride | null;
        memberOv: Record<string, { x: number; y: number }>;
        startLayout: UseCaseLayoutInfo;
        pending: { x: number; y: number } | null;
    }

    interface BoundaryResizeDrag {
        kind: "uc-bnd-resize";
        id: string;
        dir: UcBoundaryHandleDir;
        x0: number;
        y0: number;
        active: boolean;
        startRaw: { x: number; y: number };
        startW: number;
        startH: number;
        /** Natural (auto-fit) size at drag start = resize lower bound (v1.12 §21.3.3 / §21.3.5). */
        nat: { w: number; h: number };
        startOv: UseCaseBoundaryLayoutOverride | null;
        memberOv: Record<string, { x: number; y: number }>;
        startLayout: UseCaseLayoutInfo;
        pending: { x: number; y: number; w: number; h: number } | null;
    }

    /**
     * 0.10.0 §23.2.4–§23.2.5: use case group move (selection ≥ 2, press on any selected actor / use
     * case / boundary). The preview replays `applyUcGroupMove` on a clone at the pointer delta; the
     * release calls `onGroupMoveCommit`.
     */
    interface UcGroupMoveDrag {
        kind: "uc-group-move";
        x0: number;
        y0: number;
        active: boolean;
        pressType: "actor" | "usecase" | "boundary";
        pressId: string;
        items: UcMultiItem[];
        start: UcGroupStart;
        dx: number;
        dy: number;
        /** Shift + press on an already-selected item: release < 5px toggles that item out (§23.2.2 A5). */
        toggleOut: UcMultiItem | null;
        /** Plain (non-Shift) press on a selected item: release < 5px collapses to a plain single selection. */
        collapseOnClick: boolean;
    }

    /**
     * 0.15.0 §28.6 (AC-539–544): blank-canvas marquee selection. A press on blank canvas only goes
     * pending (`active: false`) — the selection is NOT cleared on pointerdown: a release < 5px clears
     * it, a move ≥ 5 client px activates the dashed rect (SVG view coordinates, pad included through
     * `clientToView`) and gates Delete / F2 / undo-redo via `setDragging(true)`. The release writes
     * the multi-selection state via `applyMarquee` (additive = Shift held at press). Never touches
     * the model / undo stack.
     */
    interface MarqueeDrag {
        kind: "marquee";
        x0: number;
        y0: number;
        active: boolean;
        additive: boolean;
        /** Pointer position in view (world) coordinates. */
        x: number;
        y: number;
    }

    type DragState = MoveDrag | LinkDrag | BoundaryMoveDrag | BoundaryResizeDrag | UcGroupMoveDrag | MarqueeDrag;

    let svgEl = $state<SVGSVGElement | undefined>();
    let drag = $state<DragState | null>(null);
    /** Transient world-coordinate override shown while dragging (never written to the model here). */
    let dragPos = $state<UseCaseLiveOverride | null>(null);
    /** Transient manual member overrides of a dragged / resized boundary (members move with the origin). */
    let liveUcOv = $state<Record<string, { x: number; y: number }> | null>(null);

    // v1.12 §21.2.1 (A1): ＋ handle hover-intent state machine (90ms show / 400ms hide grace / 120ms fade).
    let lnkVisibleId = $state<string | null>(null);
    let lnkPinnedId = $state<string | null>(null);
    let lnkTargetId: string | null = null;
    let lnkPendingShowId: string | null = null;
    let lnkShowTimer: ReturnType<typeof setTimeout> | null = null;
    let lnkHideTimer: ReturnType<typeof setTimeout> | null = null;
    let lnkLastPt: { x: number; y: number } | null = null;

    interface RenameUi {
        type: UcRenameType;
        id: string;
        original: string;
    }
    let renameUi = $state<RenameUi | null>(null);
    let renameError = $state(false);
    let renameInputEl = $state<HTMLInputElement | undefined>();
    let renameWrapEl = $state<HTMLDivElement | undefined>();
    let renameValue = $state("");

    let lastUcDown = { t: 0, x: 0, y: 0, key: "" };
    let lastUcBlank = { t: 0, x: 0, y: 0, key: "" };

    /** 0.10.0 §23.2.7: multi-selection active (≥ 2 selected) → hide boundary handles and ＋ handles. */
    const multiOn = $derived(multiSelection !== null && multiSelection.length >= 2);

    const layout = $derived.by(() => {
        if (drag && drag.kind === "uc-group-move" && drag.active) {
            // 0.10.0 §23.2.4: live 1:1 group preview — replay the kernel on a clone of the diagram at the
            // pointer delta (pins keep outside automatic shapes at their drag-start spots; no real-time yield).
            const work: Model = {
                name: "",
                packages: [],
                classifiers: [],
                relations: [],
                useCase: JSON.parse(JSON.stringify(useCase)) as UseCaseDiagram
            };
            applyUcGroupMove(work, drag.start, drag.items, { dx: drag.dx, dy: drag.dy });
            return computeUseCaseLayout(work.useCase);
        }
        return computeUseCaseLayout(useCase, { live: dragPos, liveOverrides: liveUcOv ? { useCases: liveUcOv } : null });
    });
    const shift = $derived(layout.shift);
    /**
     * 0.14.0 §27.2 (AC-504–507 / AC-510): the white paper drawn behind the use-case diagram. Computed
     * from the layout actually being rendered (live group-drag preview included), the measured canvas
     * area and the zoom. Unmeasured (area 0) → bare layout, identical to 0.13.0.
     */
    const paper = $derived(computePaper(layout.width, layout.height, areaW, areaH, zoom));

    function f1(value: number): number {
        const rounded = Math.round(value * 10) / 10;
        return Object.is(rounded, -0) ? 0 : rounded;
    }

    function zoomScale(): number {
        return zoom > 0 ? zoom : 1;
    }

    function actorName(actor: ActorNode): string {
        return actorTreeName(actor);
    }
    function nodeName(node: UseCaseNode): string {
        return useCaseTreeName(node);
    }
    function boundaryName(boundary: SystemBoundary): string {
        return boundaryTreeName(boundary);
    }
    function boundaryDisplay(boundaryId: string | null): string {
        const boundary = boundaryId ? useCase.boundaries.find((item) => item.id === boundaryId) : undefined;
        return boundary ? boundaryName(boundary) : "";
    }
    function nodeDisplay(id: string): string {
        const actor = useCase.actors.find((item) => item.id === id);
        if (actor) {
            return actorName(actor);
        }
        const node = useCase.useCases.find((item) => item.id === id);
        return node ? nodeName(node) : useCaseDisplayName(undefined);
    }

    function isMultiMember(type: UcSelection["type"], id: string): boolean {
        return multiOn && (multiSelection ?? []).some((it) => it.type === type && it.id === id);
    }

    /** 0.10.0 §23.2.7 (AC-341): every multi-selected item gets the existing single-selection highlight. */
    function isSelected(type: UcSelection["type"], id: string): boolean {
        return (selection !== null && selection.type === type && selection.id === id) || isMultiMember(type, id);
    }

    /** True when the item belongs to the current active selection set (multi set, or the plain single selection). */
    function isItemInActiveSelection(item: UcMultiItem): boolean {
        if (multiOn) {
            return (multiSelection ?? []).some((it) => sameSelectionItem(it, item));
        }
        return selection !== null && selection.type !== "relation" && sameSelectionItem(selection, item);
    }

    // ---- SVG geometry helpers (ported from Demo v14 / v21) ----

    function topRoundedPath(x: number, y: number, w: number, h: number, r: number): string {
        return `M ${f1(x)} ${f1(y + h)} L ${f1(x)} ${f1(y + r)} Q ${f1(x)} ${f1(y)} ${f1(x + r)} ${f1(y)} L ${f1(x + w - r)} ${f1(y)} Q ${f1(x + w)} ${f1(y)} ${f1(x + w)} ${f1(y + r)} L ${f1(x + w)} ${f1(y + h)} Z`;
    }

    interface ArrowGeo {
        line: { x1: number; y1: number; x2: number; y2: number };
        pts: { x: number; y: number }[];
    }

    function openArrow(geo: UseCaseEdgeGeometry): ArrowGeo {
        const { x: x1, y: y1 } = geo.pts[0];
        const { x: x2, y: y2 } = geo.pts[1];
        const ang = Math.atan2(y2 - y1, x2 - x1);
        const len = 10;
        const spread = 0.42;
        return {
            line: { x1, y1, x2, y2 },
            pts: [
                { x: x2 - len * Math.cos(ang - spread), y: y2 - len * Math.sin(ang - spread) },
                { x: x2, y: y2 },
                { x: x2 - len * Math.cos(ang + spread), y: y2 - len * Math.sin(ang + spread) }
            ]
        };
    }

    function hollowTriangle(geo: UseCaseEdgeGeometry): { tip: { x: number; y: number }; base: [{ x: number; y: number }, { x: number; y: number }] } {
        const { x: x1, y: y1 } = geo.pts[0];
        const { x: x2, y: y2 } = geo.pts[1];
        const ang = Math.atan2(y2 - y1, x2 - x1);
        const len = 12;
        const half = 5.5;
        const bx = x2 - len * Math.cos(ang);
        const by = y2 - len * Math.sin(ang);
        return {
            tip: { x: x2, y: y2 },
            base: [
                { x: bx + half * Math.sin(ang), y: by - half * Math.cos(ang) },
                { x: bx - half * Math.sin(ang), y: by + half * Math.cos(ang) }
            ]
        };
    }

    function openArrowPath(geo: UseCaseEdgeGeometry): string {
        const arrow = openArrow(geo);
        return `M ${f1(arrow.pts[0].x)} ${f1(arrow.pts[0].y)} L ${f1(arrow.pts[1].x)} ${f1(arrow.pts[1].y)} L ${f1(arrow.pts[2].x)} ${f1(arrow.pts[2].y)}`;
    }

    function trianglePoints(geo: UseCaseEdgeGeometry): string {
        const tri = hollowTriangle(geo);
        return `${f1(tri.tip.x)},${f1(tri.tip.y)} ${f1(tri.base[0].x)},${f1(tri.base[0].y)} ${f1(tri.base[1].x)},${f1(tri.base[1].y)}`;
    }

    // ---- Coordinate helpers ----

    function svgRect(): DOMRect | null {
        if (!svgEl) {
            return null;
        }
        const rect = svgEl.getBoundingClientRect();
        return rect.width > 0 ? rect : null;
    }

    function clientToView(clientX: number, clientY: number): { x: number; y: number } {
        const rect = svgRect();
        if (!rect) {
            return { x: 0, y: 0 };
        }
        return clientToViewPoint(rect, zoom, layout.width, clientX, clientY, paper.padX, paper.padY);
    }

    function boundaryAtPointInBoxes(boxes: Record<string, { x: number; y: number; w: number; h: number }>, v: { x: number; y: number }): string | null {
        for (const boundary of useCase.boundaries) {
            const box = boxes[boundary.id];
            if (!box) {
                continue;
            }
            if (v.x >= box.x && v.x <= box.x + box.w && v.y >= box.y && v.y <= box.y + box.h) {
                return boundary.id;
            }
        }
        return null;
    }

    function sameSpot(prev: { t: number; x: number; y: number }, now: number, clientX: number, clientY: number): boolean {
        return prev.t !== 0 && now - prev.t < 450 && Math.hypot(clientX - prev.x, clientY - prev.y) < 6;
    }

    function nodeTargetAtClient(x: number, y: number): { kind: UseCaseNodeKind; id: string } | null {
        let el: Element | null = null;
        try {
            el = document.elementFromPoint(x, y);
        } catch {
            el = null;
        }
        if (!el || typeof el.closest !== "function") {
            return null;
        }
        const ue = el.closest("[data-uc-usecase]");
        if (ue) {
            return { kind: "usecase", id: ue.getAttribute("data-uc-usecase") ?? "" };
        }
        const ae = el.closest("[data-uc-actor]");
        if (ae) {
            return { kind: "actor", id: ae.getAttribute("data-uc-actor") ?? "" };
        }
        return null;
    }

    // ---- v1.12 §21.2 (A1/A2): ＋ handle visibility by JS pointer geometry ----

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
     * Judgment set of a ＋ handle (A1): element box ∪ ＋ hit circle (screen radius 12px).
     * The nearest hit circle wins; inside boxes use cases win over actors (Demo order).
     */
    function lnkNodeAtClient(clientX: number, clientY: number): string | null {
        if (!svgEl) {
            return null;
        }
        const rect = svgRect();
        if (!rect) {
            return null;
        }
        const view = clientToView(clientX, clientY);
        const hitR = (LNK.HIT_R + 0.5) / zoomScale();
        let best: string | null = null;
        let bestD = Infinity;
        for (const actor of useCase.actors) {
            const box = layout.actorBoxes[actor.id];
            if (!box) {
                continue;
            }
            const d = Math.hypot(view.x - (box.x + box.w), view.y - (box.y + 21));
            if (d <= hitR && d < bestD) {
                best = `actor:${actor.id}`;
                bestD = d;
            }
        }
        for (const node of useCase.useCases) {
            const box = layout.ucBoxes[node.id];
            if (!box) {
                continue;
            }
            const d = Math.hypot(view.x - (box.x + box.w), view.y - (box.y + box.h / 2));
            if (d <= hitR && d < bestD) {
                best = `usecase:${node.id}`;
                bestD = d;
            }
        }
        if (best !== null) {
            return best;
        }
        for (let i = useCase.useCases.length - 1; i >= 0; i -= 1) {
            const node = useCase.useCases[i];
            const box = layout.ucBoxes[node.id];
            if (box && view.x >= box.x && view.x <= box.x + box.w && view.y >= box.y && view.y <= box.y + box.h) {
                return `usecase:${node.id}`;
            }
        }
        for (let i = useCase.actors.length - 1; i >= 0; i -= 1) {
            const actor = useCase.actors[i];
            const box = layout.actorBoxes[actor.id];
            if (box && view.x >= box.x && view.x <= box.x + box.w && view.y >= box.y && view.y <= box.y + box.h) {
                return `actor:${actor.id}`;
            }
        }
        return null;
    }

    /**
     * Hover-intent state machine (§21.2.1, same as ClassPreview §13): 90ms inside the judgment set
     * shows only that element's handle; leaving keeps it for 400ms; a return within the grace
     * cancels the hide without restarting the show timer; a fast pass (< 90ms) does not flash.
     */
    function lnkEvaluate(pt: { x: number; y: number } | null): void {
        lnkLastPt = pt;
        if (drag && drag.kind === "uc-link") {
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
                if (lnkTargetId === id && lnkPinnedId === null && !(drag && drag.kind === "uc-link")) {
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
                if (lnkTargetId === null && lnkPinnedId === null && !(drag && drag.kind === "uc-link")) {
                    lnkVisibleId = null;
                }
            }, LNK.HIDE_MS);
        }
    }

    /** Pins the source element's handle while a link drag is in flight (.lnk-visible + .uc-lnk-source). */
    function lnkPin(key: string): void {
        lnkClearShowTimer();
        lnkClearHideTimer();
        lnkPinnedId = key;
        lnkTargetId = key;
        lnkVisibleId = key;
    }

    /** Releases the drag pin and hides at once, then re-evaluates at the release point (Demo `ucSetLinkSource(null)`). */
    function lnkRelease(pt: { x: number; y: number } | null): void {
        lnkPinnedId = null;
        lnkVisibleId = null;
        lnkTargetId = null;
        lnkClearShowTimer();
        lnkClearHideTimer();
        lnkEvaluate(pt);
    }

    function onLnkPointerMove(event: PointerEvent): void {
        if (event.pointerType === "touch") {
            return; // touch keeps the selected-element fallback (@media (hover: none))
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

    function lnkKeyOf(srcKind: UseCaseNodeKind, sourceId: string): string {
        return `${srcKind}:${sourceId}`;
    }

    function lnkVisibleFor(key: string): boolean {
        return lnkVisibleId === key || lnkPinnedId === key;
    }

    /** A3 target highlight: the hovered actor / use case gets lnk-ok (legal) or lnk-bad (illegal / duplicate / self). */
    function nodeLinkHighlight(kind: UseCaseNodeKind, id: string): "lnk-ok" | "lnk-bad" | null {
        const d = drag;
        if (!d || d.kind !== "uc-link" || !d.active || !d.hover) {
            return null;
        }
        if (d.hover.kind !== kind || d.hover.id !== id) {
            return null;
        }
        return d.hover.ok ? "lnk-ok" : "lnk-bad";
    }

    /** B2: dragging a use case over another boundary highlights that boundary frame (.drop-ok). */
    function boundaryDropOk(id: string): boolean {
        const d = drag;
        return !!d && d.kind === "uc-move" && d.active && d.hlBoundary === id;
    }

    // ---- Drag lifecycle ----

    function addDragListeners(): void {
        window.addEventListener("pointermove", onWindowPointerMove);
        window.addEventListener("pointerup", onWindowPointerUp);
        window.addEventListener("pointercancel", onWindowPointerCancel);
    }

    function removeDragListeners(): void {
        window.removeEventListener("pointermove", onWindowPointerMove);
        window.removeEventListener("pointerup", onWindowPointerUp);
        window.removeEventListener("pointercancel", onWindowPointerCancel);
    }

    function setDragging(dragging: boolean): void {
        onDraggingChange?.(dragging);
    }

    /** Esc / view switch / zoom change / unmount: abandon the in-flight drag without writing anything. */
    export function cancelDrag(): void {
        if (!drag) {
            if (dragPos || liveUcOv) {
                dragPos = null;
                liveUcOv = null;
            }
            return;
        }
        const wasLink = drag.kind === "uc-link";
        removeDragListeners();
        drag = null;
        dragPos = null;
        liveUcOv = null;
        setDragging(false);
        if (wasLink) {
            lnkRelease(lnkLastPt);
        }
    }

    function startMoveDrag(event: PointerEvent, type: "actor" | "usecase", id: string): void {
        const box = type === "actor" ? layout.actorBoxes[id] : layout.ucBoxes[id];
        if (!box) {
            return;
        }
        const node = type === "usecase" ? useCase.useCases.find((item) => item.id === id) : undefined;
        drag = {
            kind: "uc-move",
            type,
            id,
            x0: event.clientX,
            y0: event.clientY,
            active: false,
            startRaw: { x: Math.round(box.x - shift.x), y: Math.round(box.y - shift.y) },
            pending: null,
            startBoundaryId: type === "usecase" && node ? node.boundaryId || null : null,
            frozenBoundaryBoxes: { ...layout.boundaryBoxes },
            dropTarget: null,
            hlBoundary: null,
            chip: null
        };
        addDragListeners();
        event.preventDefault();
    }

    function startLinkDrag(event: PointerEvent, srcKind: UseCaseNodeKind, sourceId: string): void {
        drag = { kind: "uc-link", srcKind, sourceId, x0: event.clientX, y0: event.clientY, active: false, cur: null, target: null, valid: null, hover: null };
        addDragListeners();
        event.preventDefault();
    }

    /** Manual member overrides (world coordinates) of a boundary at drag start. */
    function boundaryMemberOverrides(boundaryId: string): Record<string, { x: number; y: number }> {
        const out: Record<string, { x: number; y: number }> = {};
        const ovs = useCase.layout?.useCases;
        if (!ovs) {
            return out;
        }
        for (const node of useCase.useCases) {
            if (node.boundaryId !== boundaryId) {
                continue;
            }
            const record = ovs[node.id];
            if (record && typeof record.x === "number" && Number.isFinite(record.x) && typeof record.y === "number" && Number.isFinite(record.y)) {
                out[node.id] = { x: record.x, y: record.y };
            }
        }
        return out;
    }

    function translatedMembers(
        memberOv: Record<string, { x: number; y: number }>,
        dx: number,
        dy: number
    ): Record<string, { x: number; y: number }> | null {
        const ids = Object.keys(memberOv);
        if (ids.length === 0) {
            return null;
        }
        const out: Record<string, { x: number; y: number }> = {};
        for (const id of ids) {
            out[id] = { x: memberOv[id].x + dx, y: memberOv[id].y + dy };
        }
        return out;
    }

    function boundaryOverrideOf(id: string): UseCaseBoundaryLayoutOverride | null {
        const ov = useCase.layout?.boundaries?.[id];
        if (!ov || typeof ov.x !== "number" || !Number.isFinite(ov.x) || typeof ov.y !== "number" || !Number.isFinite(ov.y)) {
            return null;
        }
        const out: UseCaseBoundaryLayoutOverride = { x: ov.x, y: ov.y };
        if (typeof ov.w === "number" && Number.isFinite(ov.w)) {
            out.w = ov.w;
        }
        if (typeof ov.h === "number" && Number.isFinite(ov.h)) {
            out.h = ov.h;
        }
        return out;
    }

    /** v1.12 §21.3.4 (B4-A): press the boundary title band or blank area and move ≥ 5px to drag it. */
    function startBoundaryDrag(event: PointerEvent, id: string): void {
        const box = layout.boundaryBoxes[id];
        if (!box) {
            return;
        }
        drag = {
            kind: "uc-bnd-move",
            id,
            x0: event.clientX,
            y0: event.clientY,
            active: false,
            startRaw: { x: Math.round(box.x - shift.x), y: Math.round(box.y - shift.y) },
            startW: box.w,
            startH: box.h,
            startOv: boundaryOverrideOf(id),
            memberOv: boundaryMemberOverrides(id),
            startLayout: layout,
            pending: null
        };
        addDragListeners();
        event.preventDefault();
    }

    /** v1.12 §21.3.5 (B4-A): drag one of the 8 handles of the selected boundary (≥ 3px). */
    function startBoundaryResize(event: PointerEvent, id: string, dir: UcBoundaryHandleDir): void {
        const box = layout.boundaryBoxes[id];
        if (!box) {
            return;
        }
        drag = {
            kind: "uc-bnd-resize",
            id,
            dir,
            x0: event.clientX,
            y0: event.clientY,
            active: false,
            startRaw: { x: Math.round(box.x - shift.x), y: Math.round(box.y - shift.y) },
            startW: box.w,
            startH: box.h,
            nat: ucBoundaryNaturalSize(useCase, layout, id),
            startOv: boundaryOverrideOf(id),
            memberOv: boundaryMemberOverrides(id),
            startLayout: layout,
            pending: null
        };
        addDragListeners();
        event.preventDefault();
    }

    /**
     * Boundary resize candidate (v1.12 §21.3.5, Demo `ucBoundaryResizePending`): e / s only change the
     * size (members stay); w / n and the corner handles move the origin and resize the opposite
     * edge (members follow the origin by the same delta); shrinking stops at the natural size;
     * upper bound 4000.
     */
    function boundaryResizePending(
        d: BoundaryResizeDrag,
        dx: number,
        dy: number
    ): { x: number; y: number; w: number; h: number } {
        const minW = d.nat.w;
        const minH = d.nat.h;
        let x = d.startRaw.x;
        let y = d.startRaw.y;
        let w = d.startW;
        let h = d.startH;
        if (d.dir.includes("e")) {
            w = Math.max(minW, Math.min(BOUNDARY_SIZE_MAX, Math.round(d.startW + dx)));
        }
        if (d.dir.includes("s")) {
            h = Math.max(minH, Math.min(BOUNDARY_SIZE_MAX, Math.round(d.startH + dy)));
        }
        if (d.dir.includes("w")) {
            const right = d.startRaw.x + d.startW;
            let nx = Math.max(-COORD_LIMIT, Math.round(d.startRaw.x + dx));
            let nw = right - nx;
            if (nw < minW) {
                nw = minW;
                nx = right - minW;
            }
            x = nx;
            w = Math.min(BOUNDARY_SIZE_MAX, nw);
        }
        if (d.dir.includes("n")) {
            const bottom = d.startRaw.y + d.startH;
            let ny = Math.max(-COORD_LIMIT, Math.round(d.startRaw.y + dy));
            let nh = bottom - ny;
            if (nh < minH) {
                nh = minH;
                ny = bottom - minH;
            }
            y = ny;
            h = Math.min(BOUNDARY_SIZE_MAX, nh);
        }
        return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
    }

    function onWindowPointerMove(event: PointerEvent): void {
        const d = drag;
        if (!d) {
            return;
        }
        if (d.kind === "marquee") {
            // 0.15.0 §28.6 (AC-541 / AC-546): threshold in CLIENT px; the rect is drawn in view coords.
            if (!d.active) {
                if (Math.hypot(event.clientX - d.x0, event.clientY - d.y0) < 5) {
                    return;
                }
                d.active = true;
                setDragging(true);
                // a marquee that activates clears the blank double-click timer (a drag never opens create)
                resetPointerTimers();
                onMarqueeStart?.();
            }
            const v = clientToView(event.clientX, event.clientY);
            d.x = v.x;
            d.y = v.y;
            return;
        }
        if (d.kind === "uc-link") {
            if (!d.active) {
                if (Math.hypot(event.clientX - d.x0, event.clientY - d.y0) < 5) {
                    return;
                }
                d.active = true;
                setDragging(true);
                lnkPin(lnkKeyOf(d.srcKind, d.sourceId));
            }
            d.cur = clientToView(event.clientX, event.clientY);
            const target = nodeTargetAtClient(event.clientX, event.clientY);
            if (!target) {
                d.target = null;
                d.valid = null;
                d.hover = null;
                return;
            }
            const candidate = useCaseLinkCandidate(useCase, d.srcKind, d.sourceId, target.kind, target.id);
            d.target = candidate.ok ? target : null;
            d.valid = candidate.ok;
            d.hover = { kind: target.kind, id: target.id, ok: candidate.ok };
            return;
        }
        if (d.kind === "uc-group-move") {
            // 0.10.0 §23.2.4 (AC-345): ≥ 5px activates the 1:1 group preview (÷ zoom).
            if (!d.active) {
                if (Math.hypot(event.clientX - d.x0, event.clientY - d.y0) < 5) {
                    return;
                }
                d.active = true;
                setDragging(true);
            }
            const z = zoomScale();
            d.dx = (event.clientX - d.x0) / z;
            d.dy = (event.clientY - d.y0) / z;
            return;
        }
        if (d.kind === "uc-bnd-move") {
            if (!d.active) {
                if (Math.hypot(event.clientX - d.x0, event.clientY - d.y0) < 5) {
                    return;
                }
                d.active = true;
                setDragging(true);
            }
            const z = zoomScale();
            const raw = {
                x: Math.max(-COORD_LIMIT, Math.min(COORD_LIMIT, Math.round(d.startRaw.x + (event.clientX - d.x0) / z))),
                y: Math.max(-COORD_LIMIT, Math.min(COORD_LIMIT, Math.round(d.startRaw.y + (event.clientY - d.y0) / z)))
            };
            d.pending = raw;
            dragPos = { type: "boundary", id: d.id, x: raw.x, y: raw.y, ...(d.startOv?.w !== undefined ? { w: d.startOv.w } : {}), ...(d.startOv?.h !== undefined ? { h: d.startOv.h } : {}) };
            const ddx = raw.x - d.startRaw.x;
            const ddy = raw.y - d.startRaw.y;
            liveUcOv = translatedMembers(d.memberOv, ddx, ddy);
            return;
        }
        if (d.kind === "uc-bnd-resize") {
            if (!d.active) {
                if (Math.hypot(event.clientX - d.x0, event.clientY - d.y0) < 3) {
                    return;
                }
                d.active = true;
                setDragging(true);
            }
            const z = zoomScale();
            const p = boundaryResizePending(d, (event.clientX - d.x0) / z, (event.clientY - d.y0) / z);
            d.pending = p;
            dragPos = { type: "boundary", id: d.id, x: p.x, y: p.y, w: p.w, h: p.h };
            const odx = p.x - d.startRaw.x;
            const ody = p.y - d.startRaw.y;
            liveUcOv = translatedMembers(d.memberOv, odx, ody);
            return;
        }
        if (!d.active) {
            if (Math.hypot(event.clientX - d.x0, event.clientY - d.y0) < 5) {
                return;
            }
            d.active = true;
            setDragging(true);
        }
        const dx = (event.clientX - d.x0) / (zoom > 0 ? zoom : 1);
        const dy = (event.clientY - d.y0) / (zoom > 0 ? zoom : 1);
        const raw = {
            x: Math.max(0, Math.min(COORD_LIMIT, Math.round(d.startRaw.x + dx))),
            y: Math.max(0, Math.min(COORD_LIMIT, Math.round(d.startRaw.y + dy)))
        };
        d.pending = raw;
        dragPos = { type: d.type, id: d.id, x: raw.x, y: raw.y };
        if (d.type === "usecase") {
            const v = clientToView(event.clientX, event.clientY);
            const hit = boundaryAtPointInBoxes(d.frozenBoundaryBoxes, v);
            const cur = d.startBoundaryId || null;
            d.dropTarget = hit;
            d.hlBoundary = hit && hit !== cur ? hit : null;
            if (hit === cur) {
                d.chip = hit
                    ? { label: tf("ucChipStayIn", { boundary: boundaryDisplay(hit) }), cls: "same" }
                    : { label: t("ucChipStayOut"), cls: "same" };
            } else if (hit) {
                d.chip = { label: tf("ucChipMoveIn", { boundary: boundaryDisplay(hit) }), cls: "in" };
            } else {
                d.chip = { label: t("ucChipMoveOut"), cls: "out" };
            }
        }
    }

    function onWindowPointerUp(event: PointerEvent): void {
        const d = drag;
        if (!d) {
            return;
        }
        if (d.kind === "marquee") {
            // 0.15.0 §28.6 (AC-539–544): pending < 5px release = blank click (clears ucSelection + ucMulti
            // unless Shift was held); active release writes applyMarquee(base, hits, additive).
            const additive = d.additive;
            const wasActive = d.active;
            const x0 = d.x0;
            const y0 = d.y0;
            removeDragListeners();
            drag = null;
            setDragging(false);
            if (!wasActive) {
                if (!additive) {
                    onSelect(null);
                }
                return;
            }
            const a = clientToView(x0, y0);
            const b = clientToView(event.clientX, event.clientY);
            const rect = normalizeRect(a.x, a.y, b.x, b.y);
            const base = additive ? (multiSelection ?? []) : null;
            const hits = ucMarqueeItems(useCase, layout, rect);
            const res = applyMarquee<UcMultiItem>(base, hits, additive);
            onMarqueeChange?.(res);
            if (res.selection === null) {
                onToast(t("toastMarqueeEmpty"));
            } else {
                onToast(tf("toastMarqueeSelected", { n: Math.max(1, res.multi?.length ?? 1) }));
            }
            return;
        }
        if (d.kind === "uc-link") {
            removeDragListeners();
            drag = null;
            setDragging(false);
            lnkRelease({ x: event.clientX, y: event.clientY });
            if (!d.active) {
                return;
            }
            const target = nodeTargetAtClient(event.clientX, event.clientY);
            if (!target) {
                onToast(t("toastUcLinkDropHint"));
                return;
            }
            const candidate = useCaseLinkCandidate(useCase, d.srcKind, d.sourceId, target.kind, target.id);
            if (candidate.reason === "不能连到自身") {
                return;
            }
            if (!candidate.ok) {
                onToast(tf("toastUcLinkFailed", { reason: localizeReason(candidate.reason, english) }));
                return;
            }
            onLinkCreated({
                kind: candidate.kind as UcLinkCreated["kind"],
                fromId: candidate.fromId,
                toId: candidate.toId
            });
            return;
        }
        if (d.kind === "uc-group-move") {
            // 0.10.0 §23.2.2 (A5) / §23.2.4–§23.2.5: release < 5px = toggle out (Shift press on a selected
            // item); ≥ 5px = commit the whole group at the delta (panel does store.update + toast).
            const wasActive = d.active;
            const items = d.items;
            const toggleOut = d.toggleOut;
            const dx = d.dx;
            const dy = d.dy;
            removeDragListeners();
            drag = null;
            setDragging(false);
            if (!wasActive) {
                if (toggleOut) {
                    // Shift + press on a selected item, release < 5px → toggle it out.
                    const primary = items[items.length - 1];
                    onMultiChange?.(toggleMultiSelection<UcMultiItem>(items, primary, toggleOut));
                } else if (d.collapseOnClick) {
                    // Plain click on a selected item → collapse to a plain single selection.
                    onSelect({ type: d.pressType, id: d.pressId });
                }
                // Shift + press on an unselected item: the item was already added on press — pure add.
                return;
            }
            onGroupMoveCommit?.(items, { dx, dy });
            return;
        }
        if (d.kind === "uc-bnd-move") {
            const pending = d.pending;
            const wasActive = d.active;
            const id = d.id;
            const startOv = d.startOv;
            const startLayout = d.startLayout;
            removeDragListeners();
            drag = null;
            dragPos = null;
            liveUcOv = null;
            setDragging(false);
            if (!wasActive || !pending) {
                return;
            }
            const commit: UcBoundaryCommit = { kind: "move", id, x: pending.x, y: pending.y, startLayout };
            if (startOv?.w !== undefined) {
                commit.w = startOv.w;
            }
            if (startOv?.h !== undefined) {
                commit.h = startOv.h;
            }
            onBoundaryCommit?.(commit);
            return;
        }
        if (d.kind === "uc-bnd-resize") {
            const pending = d.pending;
            const wasActive = d.active;
            const id = d.id;
            const startLayout = d.startLayout;
            removeDragListeners();
            drag = null;
            dragPos = null;
            liveUcOv = null;
            setDragging(false);
            if (!wasActive || !pending) {
                return;
            }
            onBoundaryCommit?.({
                kind: "resize",
                id,
                x: pending.x,
                y: pending.y,
                w: pending.w,
                h: pending.h,
                startLayout
            });
            return;
        }
        const pending = d.pending;
        const wasActive = d.active;
        const dropTarget = d.dropTarget;
        const type = d.type;
        const id = d.id;
        const startBoundaryId = d.startBoundaryId;
        removeDragListeners();
        drag = null;
        dragPos = null;
        setDragging(false);
        if (!wasActive || !pending) {
            return;
        }
        const targetBoundaryId = type === "usecase" ? dropTarget || null : null;
        onMoveCommit({ type, id, x: pending.x, y: pending.y, targetBoundaryId, startBoundaryId });
    }

    function onWindowPointerCancel(): void {
        cancelDrag();
    }

    // ---- Pointer handlers ----

    // ---- 0.10.0 §23.2.2 / §23.2.4: Shift multi-select + group move (UseCaseCanvas side) ----

    /** Starts a use case group-move drag state with the drag-start snapshot. */
    function startUcGroupDrag(
        event: PointerEvent,
        press: UcMultiItem,
        items: UcMultiItem[],
        toggleOut: UcMultiItem | null,
        collapseOnClick = false
    ): void {
        const start = snapshotUcGroupMove(useCase, computeUseCaseLayout(useCase));
        drag = {
            kind: "uc-group-move",
            x0: event.clientX,
            y0: event.clientY,
            active: false,
            pressType: press.type,
            pressId: press.id,
            items,
            start,
            dx: 0,
            dy: 0,
            toggleOut,
            collapseOnClick
        };
        addDragListeners();
        event.preventDefault();
    }

    /**
     * Shift + left click (§23.2.2 A1 / AC-339 / AC-343 / AC-347): toggles actor / use case / system
     * boundary; handles, relations and blank canvas are ignored (selection unchanged). Selected item
     * with an active multi set → press starts a group drag (release < 5px toggles it out); unselected
     * item → joins at once (group drag starts when the set holds ≥ 2 items).
     */
    function handleShiftPointerDown(event: PointerEvent, target: Element): void {
        if (
            target.closest("[data-uc-bnd-handle]") !== null ||
            target.closest("[data-uc-lnk-hit]") !== null ||
            target.closest(".uml-uc-lnk-dot") !== null ||
            target.closest(".uml-uc-bnd-handle") !== null
        ) {
            return;
        }
        let item: UcMultiItem | null = null;
        const actorEl = target.closest("[data-uc-actor]");
        const useCaseEl = actorEl ? null : target.closest("[data-uc-usecase]");
        const boundaryEl = actorEl || useCaseEl ? null : target.closest("[data-uc-boundary]");
        if (actorEl) {
            const id = actorEl.getAttribute("data-uc-actor") ?? "";
            if (useCase.actors.some((a) => a.id === id)) {
                item = { type: "actor", id };
            }
        } else if (useCaseEl) {
            const id = useCaseEl.getAttribute("data-uc-usecase") ?? "";
            if (useCase.useCases.some((n) => n.id === id)) {
                item = { type: "usecase", id };
            }
        } else if (boundaryEl) {
            const id = boundaryEl.getAttribute("data-uc-boundary") ?? "";
            if (useCase.boundaries.some((b) => b.id === id)) {
                item = { type: "boundary", id };
            }
        }
        if (!item) {
            return;
        }
        const active = multiOn ? (multiSelection ?? []) : null;
        const primary = active ? active[active.length - 1] : ucMultiItemOf(selection);
        if (isItemInActiveSelection(item)) {
            if (active) {
                startUcGroupDrag(event, item, active.slice(), item);
            } else {
                onMultiChange?.(toggleMultiSelection<UcMultiItem>(null, primary, item));
            }
            return;
        }
        const next = toggleMultiSelection<UcMultiItem>(active, primary, item);
        onMultiChange?.(next);
        if (next.multi) {
            startUcGroupDrag(event, item, next.multi, null);
        }
    }

    function onSvgPointerDown(event: PointerEvent): void {
        if (event.button !== 0 || !interactive) {
            return;
        }
        if (renameUi) {
            // Clicking the canvas outside the inline editor commits (blur rules) and blocks select / drag.
            renameInputEl?.blur();
            event.preventDefault();
            return;
        }
        const target = event.target as Element | null;
        if (!target || typeof target.closest !== "function") {
            return;
        }
        // 0.10.0 §23.2.2 (A1): Shift + left click toggles the multi-selection of an actor / use case /
        // boundary; handles and relations are ignored (selection unchanged).
        // 0.15.0 §28.6 (AC-542): Shift + blank drag = additive marquee; Shift + blank click (< 5px) = unchanged.
        if (event.shiftKey) {
            event.preventDefault();
            const before = drag;
            handleShiftPointerDown(event, target);
            // A Shift press that started a group drag (selected item with an active multi set) or a
            // toggle ended inside handleShiftPointerDown; blank canvas (no actor / use case / boundary /
            // handle) leaves no drag → pending additive marquee.
            if (drag === before && ucMarqueeEligible(target)) {
                startMarqueeDrag(event, true);
            }
            return;
        }
        const lnk = target.closest("[data-uc-lnk-hit]");
        if (lnk) {
            const raw = lnk.getAttribute("data-uc-lnk-hit") ?? "";
            const sep = raw.indexOf(":");
            const kind = raw.slice(0, sep) as UseCaseNodeKind;
            const id = raw.slice(sep + 1);
            if (useCaseNodeKind(useCase, id) === kind) {
                onSelect(kind === "actor" ? { type: "actor", id } : { type: "usecase", id });
                startLinkDrag(event, kind, id);
            }
            return;
        }
        const actorEl = target.closest("[data-uc-actor]");
        if (actorEl) {
            const id = actorEl.getAttribute("data-uc-actor") ?? "";
            if (useCase.actors.some((item) => item.id === id)) {
                // 0.10.0 §23.2.4: pressing a selected actor while a multi set is active starts a group drag.
                if (multiOn && isMultiMember("actor", id)) {
                    startUcGroupDrag(event, { type: "actor", id }, (multiSelection ?? []).slice(), null, true);
                    return;
                }
                onSelect({ type: "actor", id });
                startMoveDrag(event, "actor", id);
            }
            return;
        }
        const useCaseEl = target.closest("[data-uc-usecase]");
        if (useCaseEl) {
            const id = useCaseEl.getAttribute("data-uc-usecase") ?? "";
            if (useCase.useCases.some((item) => item.id === id)) {
                if (multiOn && isMultiMember("usecase", id)) {
                    startUcGroupDrag(event, { type: "usecase", id }, (multiSelection ?? []).slice(), null, true);
                    return;
                }
                onSelect({ type: "usecase", id });
                startMoveDrag(event, "usecase", id);
            }
            return;
        }
        const handleEl = target.closest("[data-uc-bnd-handle]");
        if (handleEl) {
            const raw = handleEl.getAttribute("data-uc-bnd-handle") ?? "";
            const sep = raw.indexOf("|");
            const bid = raw.slice(0, sep);
            const dir = raw.slice(sep + 1) as UcBoundaryHandleDir;
            if (useCase.boundaries.some((item) => item.id === bid)) {
                onSelect({ type: "boundary", id: bid });
                startBoundaryResize(event, bid, dir);
            }
            return;
        }
        const boundaryEl = target.closest("[data-uc-boundary]");
        if (boundaryEl) {
            const id = boundaryEl.getAttribute("data-uc-boundary") ?? "";
            if (useCase.boundaries.some((item) => item.id === id)) {
                if (multiOn && isMultiMember("boundary", id)) {
                    startUcGroupDrag(event, { type: "boundary", id }, (multiSelection ?? []).slice(), null, true);
                    return;
                }
                onSelect({ type: "boundary", id });
                startBoundaryDrag(event, id);
            }
            return;
        }
        const edgeEl = target.closest("[data-uc-edge]");
        if (edgeEl) {
            const id = edgeEl.getAttribute("data-uc-edge") ?? "";
            if (useCase.relations.some((item) => item.id === id)) {
                onSelect({ type: "relation", id });
            }
            return;
        }
        // 0.15.0 §28.6 (AC-541): a blank press only goes pending — the selection is cleared on a < 5px
        // release (or replaced by the marquee hits on an active drag), never on pointerdown.
        startMarqueeDrag(event, false);
    }

    /** 0.15.0 §28.6 (AC-543): Shift + press on blank canvas (no actor / use case / boundary, no handle, no edge). */
    function ucMarqueeEligible(target: Element): boolean {
        if (
            target.closest("[data-uc-bnd-handle]") !== null ||
            target.closest(".uml-uc-bnd-handle") !== null ||
            target.closest("[data-uc-lnk-hit]") !== null ||
            target.closest(".uml-uc-lnk-dot") !== null
        ) {
            return false;
        }
        return (
            target.closest("[data-uc-actor]") === null &&
            target.closest("[data-uc-usecase]") === null &&
            target.closest("[data-uc-boundary]") === null &&
            target.closest("[data-uc-edge]") === null
        );
    }

    /** Starts a pending marquee (not a drag yet): the release / move handlers live on window. */
    function startMarqueeDrag(event: PointerEvent, additive: boolean): void {
        const start = clientToView(event.clientX, event.clientY);
        drag = { kind: "marquee", x0: event.clientX, y0: event.clientY, active: false, additive, x: start.x, y: start.y };
        addDragListeners();
        if (additive) {
            event.preventDefault();
        }
    }

    /** 0.15.0 §28.6: current marquee rect in view coordinates (null while pending / inactive). */
    const marqueeRect = $derived.by(() => {
        if (!drag || drag.kind !== "marquee" || !drag.active) {
            return null;
        }
        const a = clientToView(drag.x0, drag.y0);
        return normalizeRect(a.x, a.y, drag.x, drag.y);
    });

    function onCapturePointerDown(event: PointerEvent): void {
        if (event.button !== 0 || !interactive) {
            resetPointerTimers();
            return;
        }
        // 0.10.0 §23.2.2 (AC-340): Shift presses never count as (or complete) a double-click.
        if (event.shiftKey) {
            resetPointerTimers();
            return;
        }
        const target = event.target as Element | null;
        if (!target || typeof target.closest !== "function") {
            resetPointerTimers();
            return;
        }
        if (target.closest(".inline-rename-wrap")) {
            resetPointerTimers();
            return;
        }
        const now = performance.now();
        const nameHit = target.closest("[data-uc-name-hit]");
        if (nameHit) {
            const key = nameHit.getAttribute("data-uc-name-hit") ?? "";
            if (lastUcDown.t !== 0 && lastUcDown.key === `N:${key}` && now - lastUcDown.t < 450 && Math.hypot(event.clientX - lastUcDown.x, event.clientY - lastUcDown.y) < 6) {
                resetPointerTimers();
                event.preventDefault();
                event.stopPropagation();
                const sep = key.indexOf(":");
                const kind = key.slice(0, sep) as UcRenameType;
                const id = key.slice(sep + 1);
                void startRename(kind, id);
                return;
            }
            lastUcDown = { t: now, x: event.clientX, y: event.clientY, key: `N:${key}` };
            return;
        }
        lastUcDown = { t: 0, x: 0, y: 0, key: "" };
        const edgeHit = target.closest("[data-uc-edge]");
        if (edgeHit) {
            if (drag) {
                return;
            }
            const key = edgeHit.getAttribute("data-uc-edge") ?? "";
            if (lastUcBlank.key === `E:${key}` && sameSpot(lastUcBlank, now, event.clientX, event.clientY)) {
                resetPointerTimers();
                event.preventDefault();
                event.stopPropagation();
                edgeDoubleClick(key, event.clientX, event.clientY);
                return;
            }
            lastUcBlank = { t: now, x: event.clientX, y: event.clientY, key: `E:${key}` };
            return;
        }
        lastUcBlank.key = "";
        if (target.closest("[data-uc-actor]") || target.closest("[data-uc-usecase]") || target.closest("[data-uc-lnk-hit]") || target.closest("[data-uc-bnd-handle]")) {
            resetPointerTimers();
            return;
        }
        if (drag) {
            resetPointerTimers();
            return;
        }
        if (sameSpot(lastUcBlank, now, event.clientX, event.clientY)) {
            resetPointerTimers();
            event.preventDefault();
            event.stopPropagation();
            const v = clientToView(event.clientX, event.clientY);
            const boundaryId = boundaryAtPointInBoxes(layout.boundaryBoxes, v);
            onOpenCreateMenu({ clientX: event.clientX, clientY: event.clientY, vx: v.x, vy: v.y, boundaryId });
            return;
        }
        lastUcBlank = { t: now, x: event.clientX, y: event.clientY, key: "" };
    }

    function resetPointerTimers(): void {
        lastUcDown = { t: 0, x: 0, y: 0, key: "" };
        lastUcBlank = { t: 0, x: 0, y: 0, key: "" };
    }

    function edgeDoubleClick(relationId: string, clientX: number, clientY: number): void {
        const relation = useCase.relations.find((item) => item.id === relationId);
        if (!relation) {
            return;
        }
        const fromKind = useCaseNodeKind(useCase, relation.fromId);
        const toKind = useCaseNodeKind(useCase, relation.toId);
        if (!fromKind || !toKind) {
            return;
        }
        const kinds = useCaseKindsFor(fromKind, toKind);
        if (kinds.length >= 2) {
            onOpenKindPicker({ relationId, clientX, clientY });
            return;
        }
        // Unique legal kind for these endpoints (actor–usecase association / actor–actor generalization):
        // double-click behaves like a single click (select only).
        onSelect({ type: "relation", id: relationId });
    }

    // ---- Inline rename ----

    export async function startRenameSelected(): Promise<void> {
        if (selection) {
            await startRename(selection.type as UcRenameType, selection.id);
        }
    }

    export async function startRename(type: UcRenameType, id: string): Promise<void> {
        if (!interactive || drag || renameUi || renameError) {
            return;
        }
        let original: string | null = null;
        if (type === "actor") {
            original = useCase.actors.find((item) => item.id === id)?.name ?? null;
        } else if (type === "usecase") {
            original = useCase.useCases.find((item) => item.id === id)?.name ?? null;
        } else {
            original = useCase.boundaries.find((item) => item.id === id)?.name ?? null;
        }
        if (original === null) {
            return;
        }
        resetPointerTimers();
        onSelect({ type, id });
        renameError = false;
        renameValue = original;
        renameUi = { type, id, original };
        await tick();
        if (!renameUi || !renameInputEl) {
            return;
        }
        renameInputEl.value = original;
        renameInputEl.focus();
        try {
            renameInputEl.select();
        } catch {
            // select() is optional
        }
    }

    function closeRename(): void {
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

    function onRenameInput(): void {
        if (!renameUi) {
            return;
        }
        renameValue = renameInputEl?.value ?? "";
        if (renameError && renameValue.trim() !== "") {
            renameError = false;
        }
    }

    function commitRename(fromBlur: boolean): void {
        const r = renameUi;
        if (!r) {
            return;
        }
        let value = (renameInputEl?.value ?? renameValue).trim();
        if (value === "") {
            if (fromBlur) {
                closeRename();
                onToast(t("nameRequired"), 2600);
                return;
            }
            renameError = true;
            triggerRenameShake();
            renameInputEl?.focus();
            return;
        }
        if (Array.from(value).length > RENAME_MAX) {
            value = Array.from(value).slice(0, RENAME_MAX).join("");
        }
        const type = r.type;
        const id = r.id;
        const original = r.original;
        closeRename();
        if (value !== original) {
            onRenameCommit(type, id, value);
        }
    }

    function onRenameKeyDown(event: KeyboardEvent): void {
        if (!renameUi) {
            return;
        }
        if (event.isComposing || event.keyCode === 229) {
            return;
        }
        if (event.key === "Enter") {
            event.preventDefault();
            event.stopPropagation();
            commitRename(false);
        } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            closeRename();
        }
    }

    const renameGeometry = $derived.by(() => {
        const r = renameUi;
        if (!r) {
            return null;
        }
        const z = zoom > 0 ? zoom : 1;
        let world: { x: number; y: number; w: number; h: number };
        if (r.type === "actor") {
            const box = layout.actorBoxes[r.id];
            if (!box) {
                return null;
            }
            const width = Math.max(box.w, 140);
            world = { x: box.x + box.w / 2 - width / 2, y: box.y + box.h - 23, w: width, h: 20 };
        } else if (r.type === "usecase") {
            const box = layout.ucBoxes[r.id];
            if (!box) {
                return null;
            }
            const width = Math.max(box.w - 18, 100);
            world = { x: box.x + box.w / 2 - width / 2, y: box.y + box.h / 2 - 11, w: width, h: 22 };
        } else {
            const box = layout.boundaryBoxes[r.id];
            if (!box) {
                return null;
            }
            const width = Math.max(Math.min(box.w - 16, 240), 140);
            world = { x: box.x + 8, y: box.y + 5, w: width, h: 24 };
        }
        return {
            // 0.14.0 §27.5 (AC-516): the overlay is positioned relative to the wrap (= paper top-left), so the
            // centered paper pad shifts world (0,0) to (padX × z, padY × z).
            left: f1((world.x + paper.padX) * z),
            top: f1((world.y + paper.padY) * z),
            width: f1(world.w * z),
            height: f1(world.h * z),
            fontSize: f1(12 * z),
            aria: r.type === "actor" ? t("renameUcActorAria") : r.type === "usecase" ? t("renameUcUseCaseAria") : t("renameUcBoundaryAria")
        };
    });

    // ---- Selection / chip geometry for the template ----

    function relationSelected(relation: UseCaseRelation): boolean {
        return isSelected("relation", relation.id);
    }

    function chipGeometry(): { x: number; y: number; w: number; h: number; bg: string; label: string } | null {
        const d = drag;
        if (!d || d.kind !== "uc-move" || !d.active || !d.chip || !dragPos) {
            return null;
        }
        const box = d.type === "actor" ? layout.actorBoxes[d.id] : layout.ucBoxes[d.id];
        if (!box) {
            return null;
        }
        const chip = d.chip;
        const cw = Math.ceil(labelWidth(chip.label)) + 18;
        const ch = 22;
        const bg = chip.cls === "in" ? "#2563eb" : chip.cls === "out" ? "#b45309" : "#475569";
        return { x: box.x + box.w / 2 - cw / 2, y: box.y - 30, w: cw, h: ch, bg, label: chip.label };
    }

    function labelWidth(text: string): number {
        let width = 0;
        for (const char of Array.from(text)) {
            const code = char.codePointAt(0) ?? 0;
            const wide = (code >= 0x2e80 && code <= 0x9fff) || (code >= 0xf900 && code <= 0xfaff) || (code >= 0xff00 && code <= 0xffef);
            width += wide ? 11.5 : 11.5 * 0.56;
        }
        return width;
    }

    /** A3 ghost line: from the source element's centre to the pointer (main colour / red). */
    function ghostGeometry(): { x1: number; y1: number; x2: number; y2: number; stroke: string } | null {
        const d = drag;
        if (!d || d.kind !== "uc-link" || !d.active || !d.cur) {
            return null;
        }
        const box = d.srcKind === "actor" ? layout.actorBoxes[d.sourceId] : layout.ucBoxes[d.sourceId];
        if (!box) {
            return null;
        }
        return {
            x1: box.x + box.w / 2,
            y1: box.y + box.h / 2,
            x2: d.cur.x,
            y2: d.cur.y,
            stroke: d.valid === false ? UC_COLORS.bad : UC_COLORS.accent
        };
    }

    type BoundaryHandleTuple = [UcBoundaryHandleDir, number, number, string];

    /** The 8 resize handles of a selected boundary: [dir, x, y, cursor] (Demo order). */
    function boundaryHandlePoints(box: { x: number; y: number; w: number; h: number }): BoundaryHandleTuple[] {
        return [
            ["nw", box.x, box.y, "nwse-resize"],
            ["n", box.x + box.w / 2, box.y, "ns-resize"],
            ["ne", box.x + box.w, box.y, "nesw-resize"],
            ["e", box.x + box.w, box.y + box.h / 2, "ew-resize"],
            ["se", box.x + box.w, box.y + box.h, "nwse-resize"],
            ["s", box.x + box.w / 2, box.y + box.h, "ns-resize"],
            ["sw", box.x, box.y + box.h, "nesw-resize"],
            ["w", box.x, box.y + box.h / 2, "ew-resize"]
        ];
    }

    const edgeGeoOf = (relationId: string): UseCaseEdgeGeometry | undefined => layout.edgeGeo[relationId];
    const labelOf = (relationId: string): UseCaseLabelBox | null => layout.edgeGeo[relationId]?.label ?? null;

    // A zoom change interrupts an in-flight drag (v1.12 §21.2.3 / §21.3.4: 缩放 → 取消并清除).
    let zoomEffectReady = false;
    $effect(() => {
        const z = zoom;
        if (!zoomEffectReady) {
            zoomEffectReady = true;
            return;
        }
        void z;
        if (untrack(() => drag)) {
            cancelDrag();
        }
    });

    /** 0.15.0 §28.6 (AC-544): a window blur cancels an in-flight marquee without writing anything. */
    function onWindowBlur(): void {
        onLnkLeave();
        if (drag && drag.kind === "marquee") {
            cancelDrag();
        }
    }

    // Remove any listeners / hover timers if the component is torn down mid-drag (view switch / project switch).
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
            lnkClearShowTimer();
            lnkClearHideTimer();
            removeDragListeners();
            setDragging(false);
        };
    });
</script>

<svg
    bind:this={svgEl}
    class="uml-diagram uml-uc-diagram"
    class:is-dragging={drag !== null && drag.active}
    xmlns="http://www.w3.org/2000/svg"
    role="img"
    aria-label={t("ucPreviewAria")}
    viewBox={`${-paper.padX} ${-paper.padY} ${paper.viewW} ${paper.viewH}`}
    width={paper.screenW}
    height={paper.screenH}
    style={`width:${paper.screenW}px;height:${paper.screenH}px`}
    onpointerdowncapture={onCapturePointerDown}
    onpointerdown={onSvgPointerDown}
    ondragstart={(event) => event.preventDefault()}
>
    <!-- 1) System boundaries (bottom layer) -->
    {#each useCase.boundaries as boundary (boundary.id)}
        {@const box = layout.boundaryBoxes[boundary.id]}
        {#if box}
            {@const on = isSelected("boundary", boundary.id)}
            <g class="uml-uc-boundary" class:is-selected={on} class:is-multi={isMultiMember("boundary", boundary.id)} class:drop-ok={boundaryDropOk(boundary.id)} data-uc-boundary={boundary.id}>
                <rect
                    class="uml-uc-bnd-box"
                    x={f1(box.x)}
                    y={f1(box.y)}
                    width={f1(box.w)}
                    height={f1(box.h)}
                    rx="6"
                    fill="rgba(255,255,255,0.6)"
                    stroke={on ? UC_COLORS.accent : UC_COLORS.bStroke}
                    stroke-width={on ? 2.2 : 1.4}
                />
                <path
                    class="uml-uc-bnd-head"
                    d={topRoundedPath(box.x + 1, box.y + 1, box.w - 2, UC_GEOM.BND_TAB_H - 1, 5)}
                    fill={UC_COLORS.bFill}
                    stroke={UC_COLORS.bStroke}
                    stroke-width="1.2"
                />
                <text
                    class="uml-uc-bnd-name"
                    x={f1(box.x + 12)}
                    y={f1(box.y + UC_GEOM.BND_TAB_H / 2 + 0.5)}
                    dominant-baseline="central"
                    font-size="12"
                    font-weight="700"
                    fill={UC_COLORS.bText}
                >{fitUseCaseName(boundaryName(boundary), Math.max(20, box.w - 24))}</text>
                <rect
                    class="uml-uc-name-hit"
                    data-uc-name-hit={`boundary:${boundary.id}`}
                    x={f1(box.x)}
                    y={f1(box.y)}
                    width={f1(box.w)}
                    height={UC_GEOM.BND_TAB_H}
                    rx="4"
                    fill="transparent"
                    pointer-events="all"
                />
            </g>
        {/if}
    {/each}

    <!-- 2) Relations (lines, arrows, triangles; 14px screen-wide transparent hit halo) -->
    {#each useCase.relations as relation (relation.id)}
        {@const geo = edgeGeoOf(relation.id)}
        {#if geo}
            {@const on = relationSelected(relation)}
            {@const color = on ? UC_COLORS.accent : UC_COLORS.edge}
            {@const a = geo.pts[0]}
            {@const b = geo.pts[1]}
            <g class="uml-uc-edge" class:is-selected={on} data-uc-edge={relation.id} data-uc-kind={relation.kind}>
                <line
                    class="uml-uc-edge-halo"
                    x1={f1(a.x)}
                    y1={f1(a.y)}
                    x2={f1(b.x)}
                    y2={f1(b.y)}
                    stroke="transparent"
                    stroke-width={f1(14 / (zoom > 0 ? zoom : 1))}
                    pointer-events="stroke"
                />
                <line
                    class="uml-uc-edge-line"
                    x1={f1(a.x)}
                    y1={f1(a.y)}
                    x2={f1(b.x)}
                    y2={f1(b.y)}
                    stroke={color}
                    stroke-width={on ? 2.4 : 1.5}
                    stroke-dasharray={relation.kind === "INCLUDE" || relation.kind === "EXTEND" ? "6 4" : undefined}
                    stroke-linecap="round"
                />
                {#if relation.kind === "INCLUDE" || relation.kind === "EXTEND"}
                    <path class="uml-uc-arrow" d={openArrowPath(geo)} fill="none" stroke={color} stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
                {:else if relation.kind === "GENERALIZATION"}
                    <polygon class="uml-uc-tri" points={trianglePoints(geo)} fill="#ffffff" stroke={color} stroke-width="1.5" stroke-linejoin="round" />
                {/if}
            </g>
        {/if}
    {/each}

    <!-- 3) Actors -->
    {#each useCase.actors as actor (actor.id)}
        {@const box = layout.actorBoxes[actor.id]}
        {#if box}
            {@const on = isSelected("actor", actor.id)}
            {@const cx = box.x + box.w / 2}
            {@const top = box.y}
            {@const color = on ? UC_COLORS.accent : UC_COLORS.actor}
            {@const headCy = top + 7}
            {@const neck = headCy + 6.5}
            {@const hip = top + 27}
            {@const armY = top + 17}
            {@const legsEnd = top + 41}
            <g
                class="uml-uc-actor"
                class:is-selected={on}
                class:is-multi={isMultiMember("actor", actor.id)}
                class:lnk-ok={nodeLinkHighlight("actor", actor.id) === "lnk-ok"}
                class:lnk-bad={nodeLinkHighlight("actor", actor.id) === "lnk-bad"}
                data-uc-actor={actor.id}
            >
                <rect class="uml-uc-actor-bg" x={f1(box.x)} y={f1(box.y)} width={f1(box.w)} height={f1(box.h)} rx="6" fill="transparent" />
                <ellipse class="uml-uc-actor-halo" cx={f1(cx)} cy={f1(top + 21)} rx="16" ry="23" fill="none" stroke={color} stroke-width={on ? 2 : 0} />
                <circle cx={f1(cx)} cy={f1(headCy)} r="6.5" fill="none" stroke={color} stroke-width="1.7" />
                <line x1={f1(cx)} y1={f1(neck)} x2={f1(cx)} y2={f1(hip)} stroke={color} stroke-width="1.7" stroke-linecap="round" />
                <line x1={f1(cx - 10)} y1={f1(armY)} x2={f1(cx + 10)} y2={f1(armY)} stroke={color} stroke-width="1.7" stroke-linecap="round" />
                <line x1={f1(cx)} y1={f1(hip)} x2={f1(cx - 8)} y2={f1(legsEnd)} stroke={color} stroke-width="1.7" stroke-linecap="round" />
                <line x1={f1(cx)} y1={f1(hip)} x2={f1(cx + 8)} y2={f1(legsEnd)} stroke={color} stroke-width="1.7" stroke-linecap="round" />
                <text
                    class="uml-uc-actor-name"
                    x={f1(cx)}
                    y={f1(box.y + box.h - 8)}
                    text-anchor="middle"
                    font-size={UC_GEOM.ACTOR_FS}
                    font-weight={on ? "700" : "600"}
                    fill={on ? UC_COLORS.accent : UC_COLORS.actor}
                >{fitUseCaseName(actorName(actor), box.w - 4)}</text>
                <rect
                    class="uml-uc-name-hit"
                    data-uc-name-hit={`actor:${actor.id}`}
                    x={f1(box.x + 4)}
                    y={f1(box.y + box.h - 22)}
                    width={f1(box.w - 8)}
                    height="18"
                    rx="3"
                    fill="transparent"
                    pointer-events="all"
                />
            </g>
        {/if}
    {/each}

    <!-- 4) Use cases -->
    {#each useCase.useCases as node (node.id)}
        {@const box = layout.ucBoxes[node.id]}
        {#if box}
            {@const on = isSelected("usecase", node.id)}
            {@const cx = box.x + box.w / 2}
            {@const cy = box.y + box.h / 2}
            <g
                class="uml-uc-usecase"
                class:is-selected={on}
                class:is-multi={isMultiMember("usecase", node.id)}
                class:lnk-ok={nodeLinkHighlight("usecase", node.id) === "lnk-ok"}
                class:lnk-bad={nodeLinkHighlight("usecase", node.id) === "lnk-bad"}
                data-uc-usecase={node.id}
            >
                <ellipse
                    class="uml-uc-usecase-shape"
                    cx={f1(cx)}
                    cy={f1(cy)}
                    rx={f1(box.w / 2)}
                    ry={f1(box.h / 2)}
                    fill={UC_COLORS.fill}
                    stroke={on ? UC_COLORS.accent : UC_COLORS.stroke}
                    stroke-width={on ? 2.4 : 1.5}
                />
                <text
                    class="uml-uc-usecase-name"
                    x={f1(cx)}
                    y={f1(cy + 0.5)}
                    text-anchor="middle"
                    dominant-baseline="central"
                    font-size={UC_GEOM.USECASE_FS}
                    font-weight={on ? "700" : "600"}
                    fill="#1f2328"
                >{fitUseCaseName(nodeName(node), box.w - 18)}</text>
                <ellipse
                    class="uml-uc-name-hit"
                    data-uc-name-hit={`usecase:${node.id}`}
                    cx={f1(cx)}
                    cy={f1(cy)}
                    rx={f1(box.w / 2 - 2)}
                    ry={f1(box.h / 2 - 2)}
                    fill="transparent"
                    pointer-events="all"
                />
            </g>
        {/if}
    {/each}

    <!-- 4b) Relation label plates (topmost; the plate itself is a hit target for its relation) -->
    {#each useCase.relations as relation (relation.id)}
        {@const label = labelOf(relation.id)}
        {#if label}
            {@const on = relationSelected(relation)}
            <g
                class="uml-uc-edge-label-layer"
                class:is-selected={on}
                data-uc-edge-label={relation.id}
                data-uc-edge={relation.id}
                pointer-events="all"
            >
                <rect
                    class="uml-uc-edge-label-bg"
                    x={f1(label.x)}
                    y={f1(label.y)}
                    width={f1(label.w)}
                    height={f1(label.h)}
                    rx="3"
                    fill="#ffffff"
                    fill-opacity="0.94"
                    pointer-events="all"
                />
                <text
                    class="uml-uc-edge-label"
                    class:is-stereo={relation.kind === "INCLUDE" || relation.kind === "EXTEND"}
                    x={f1(label.x + label.w / 2)}
                    y={f1(label.y + label.h / 2 + 0.5)}
                    text-anchor="middle"
                    dominant-baseline="central"
                    font-size="11"
                    font-weight="700"
                    fill={on ? UC_COLORS.accent : UC_COLORS.label}
                >{label.text}</text>
            </g>
        {/if}
    {/each}

    <!-- 4c) v1.12 §21.3.5 (B4-A): 8 resize handles of the selected boundary (under the ＋ layer, so the ＋ wins) -->
    {#if !multiOn && selection && selection.type === "boundary" && layout.boundaryBoxes[selection.id]}
        {@const bb = layout.boundaryBoxes[selection.id]}
        {@const zb = zoom > 0 ? zoom : 1}
        {@const hs = Math.max(4, Math.min(18, 8 / zb))}
        {@const hh = Math.max(8, Math.min(30, 20 / zb))}
        <g class="uml-uc-bnd-handles" data-uc-bnd-handles={selection.id}>
            {#each boundaryHandlePoints(bb) as [dir, hx, hy, cursor] (dir)}
                <g class="uml-uc-bnd-handle" data-uc-bnd-handle={`${selection.id}|${dir}`} style={`cursor:${cursor}`}>
                    <rect x={f1(hx - hh / 2)} y={f1(hy - hh / 2)} width={f1(hh)} height={f1(hh)} fill="transparent" />
                    <rect
                        class="uml-uc-bnd-handle-dot"
                        x={f1(hx - hs / 2)}
                        y={f1(hy - hs / 2)}
                        width={f1(hs)}
                        height={f1(hs)}
                        rx="1.5"
                        fill="#ffffff"
                        stroke={UC_COLORS.accent}
                        stroke-width={f1(1.4 / zb + 0.6)}
                    />
                </g>
            {/each}
        </g>
    {/if}

    <!-- 5) ＋ link handles (v1.12 A1/A2: hidden by default; hover intent 90ms / 400ms grace / 120ms fade; visible 8.5px / hit 12px ÷ zoom) -->
    <g class="uml-uc-lnk-layer">
        {#each useCase.actors as actor (actor.id)}
            {@const box = layout.actorBoxes[actor.id]}
            {#if box}
                {@const hx = box.x + box.w}
                {@const hy = box.y + 21}
                {@const zz = zoom > 0 ? zoom : 1}
                {@const r = LNK.VIS_R / zz}
                {@const hr = LNK.HIT_R / zz}
                {@const key = `actor:${actor.id}`}
                {@const on = !multiOn && lnkVisibleFor(key)}
                <g class="uml-uc-lnk-dot" class:lnk-visible={on} class:uc-lnk-source={lnkPinnedId === key} class:is-sel={!multiOn && isSelected("actor", actor.id)} data-uc-lnk-hit={key}>
                    <circle cx={f1(hx)} cy={f1(hy)} r={f1(r)} fill="#ffffff" stroke={UC_COLORS.accent} stroke-width={f1(1.4 / zz)} pointer-events="none" />
                    <line x1={f1(hx - r * 0.5)} y1={f1(hy)} x2={f1(hx + r * 0.5)} y2={f1(hy)} stroke={UC_COLORS.accent} stroke-width={f1(1.6 / zz)} pointer-events="none" />
                    <line x1={f1(hx)} y1={f1(hy - r * 0.5)} x2={f1(hx)} y2={f1(hy + r * 0.5)} stroke={UC_COLORS.accent} stroke-width={f1(1.6 / zz)} pointer-events="none" />
                    <circle class="uml-uc-lnk-hit" class:is-on={on} cx={f1(hx)} cy={f1(hy)} r={f1(hr)} fill="transparent" pointer-events="all" style="cursor:crosshair" />
                </g>
            {/if}
        {/each}
        {#each useCase.useCases as node (node.id)}
            {@const box = layout.ucBoxes[node.id]}
            {#if box}
                {@const hx = box.x + box.w}
                {@const hy = box.y + box.h / 2}
                {@const zz = zoom > 0 ? zoom : 1}
                {@const r = LNK.VIS_R / zz}
                {@const hr = LNK.HIT_R / zz}
                {@const key = `usecase:${node.id}`}
                {@const on = !multiOn && lnkVisibleFor(key)}
                <g class="uml-uc-lnk-dot" class:lnk-visible={on} class:uc-lnk-source={lnkPinnedId === key} class:is-sel={!multiOn && isSelected("usecase", node.id)} data-uc-lnk-hit={key}>
                    <circle cx={f1(hx)} cy={f1(hy)} r={f1(r)} fill="#ffffff" stroke={UC_COLORS.accent} stroke-width={f1(1.4 / zz)} pointer-events="none" />
                    <line x1={f1(hx - r * 0.5)} y1={f1(hy)} x2={f1(hx + r * 0.5)} y2={f1(hy)} stroke={UC_COLORS.accent} stroke-width={f1(1.6 / zz)} pointer-events="none" />
                    <line x1={f1(hx)} y1={f1(hy - r * 0.5)} x2={f1(hx)} y2={f1(hy + r * 0.5)} stroke={UC_COLORS.accent} stroke-width={f1(1.6 / zz)} pointer-events="none" />
                    <circle class="uml-uc-lnk-hit" class:is-on={on} cx={f1(hx)} cy={f1(hy)} r={f1(hr)} fill="transparent" pointer-events="all" style="cursor:crosshair" />
                </g>
            {/if}
        {/each}
    </g>

    <!-- 6) Drag-reparent chip above the dragged use case -->
    {#if chipGeometry()}
        {@const chip = chipGeometry()!}
        <g class="uml-uc-drop-chip" data-uc-chip={drag && drag.kind === "uc-move" && drag.chip ? drag.chip.cls : ""} pointer-events="none">
            <rect x={f1(chip.x)} y={f1(chip.y)} width={f1(chip.w)} height={chip.h} rx="6" fill={chip.bg} fill-opacity="0.94" />
            <text x={f1(chip.x + chip.w / 2)} y={f1(chip.y + chip.h / 2 + 0.5)} text-anchor="middle" dominant-baseline="central" font-size="11.5" font-weight="600" fill="#ffffff">{chip.label}</text>
        </g>
    {/if}

    <!-- 7) Link-drag ghost line (v1.12 §21.2.3 A3: source element centre → pointer + end dot r=4) -->
    {#if ghostGeometry()}
        {@const ghost = ghostGeometry()!}
        <g id="uc-ghost-line" class="uml-uc-ghost" data-testid="uc-link-ghost" pointer-events="none">
            <line
                x1={f1(ghost.x1)}
                y1={f1(ghost.y1)}
                x2={f1(ghost.x2)}
                y2={f1(ghost.y2)}
                stroke={ghost.stroke}
                stroke-width="2"
                stroke-dasharray="5 4"
                stroke-linecap="round"
            />
            <circle class="uml-uc-ghost-dot" cx={f1(ghost.x2)} cy={f1(ghost.y2)} r="4" fill={ghost.stroke} />
        </g>
    {/if}

    <!-- 0.15.0 §28.6 (AC-544): marquee selection rect in SVG view coordinates (pointer-events none) -->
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

{#if renameUi && renameGeometry}
    <div
        class={`inline-rename-wrap uml-uc-rename-wrap type-${renameUi.type}`}
        class:is-invalid={renameError}
        id="uc-inline-rename-wrap"
        bind:this={renameWrapEl}
        style={`left:${renameGeometry.left}px;top:${renameGeometry.top}px;width:${renameGeometry.width}px;height:${renameGeometry.height}px`}
    >
        <input
            id="uc-inline-rename"
            class="inline-rename"
            type="text"
            maxlength={RENAME_MAX}
            autocomplete="off"
            spellcheck="false"
            bind:this={renameInputEl}
            data-rename-type={renameUi.type}
            data-rename-id={renameUi.id}
            aria-label={renameGeometry.aria}
            aria-invalid={renameError ? "true" : "false"}
            aria-describedby="uc-inline-rename-err"
            style={`font-size:${renameGeometry.fontSize}px`}
            oninput={onRenameInput}
            onkeydown={onRenameKeyDown}
            onblur={() => commitRename(true)}
        />
        <div id="uc-inline-rename-err" class="inline-rename-err" role="alert" hidden={!renameError}>{t("nameRequired")}</div>
    </div>
{/if}
