<script lang="ts">
    /**
     * Interactive sequence diagram canvas (spec v1.18 §26.3–§26.4, 0.13.0 D2 / task #151).
     *
     * Same geometry source as the .drawio export (`computeSequenceLayout`). The component only
     * renders + emits events; ModelPanel owns `store.update`, selection and toasts.
     *
     * Gestures:
     * - press on a lifeline hit band (12px) and drag ≥ 5px → link drag (ghost dashed line snapped
     *   to the target column + column highlight + live preview with the draft row inserted); release
     *   on a valid target → inline draft editor (not persisted); release out of bounds → cancel +
     *   `onToast(seqDropLinkHint)`; Esc / pointercancel / window blur → cancel without toast.
     * - press on a participant header box and drag ≥ 5px → column reorder (nearest column).
     * - press on a message line / label plate and drag ≥ 5px → row reorder (insertion by drop Y).
     * - press without dragging (< 5px) → click select (same as 0.12.0).
     * - draft editor: kind select (sync / async / reply, reply disabled for self-calls), label
     *   (≤ 60 code points), Enter commits (IME composing ignored), empty Enter shows a red bar,
     *   blur commits when text exists / cancels otherwise, Esc / cancel button cancels.
     * - after an Enter commit → chained linking (`chainFrom = new message toId`): clicking or
     *   dragging any lifeline opens the next draft (appended at the end).
     *
     * Three transient states (`drag.active`, `draft`, `chain`) are reported through
     * `onDraggingChange` (true while any of them is active) so ModelPanel gates Esc / Delete / F2 /
     * undo-redo / `interactive`. `export cancelDrag()` cancels all three (view switch / project
     * switch / window blur); `export cancelEsc()` resolves the Esc order (draft → drag / chain).
     */
    import { onMount, tick, untrack } from "svelte";
    import { t, tf } from "@/i18n";
    import { fitText, NOTE_GEOM } from "@/model/drawio/classLayout";
    import {
        computeSequenceLayout,
        seqInsertIndexAtY,
        seqParticipantIndexAtPoint,
        seqParticipantIndexAtX,
        seqReorderIndexByY,
        SEQ_GEOM,
        type SequenceLayout
    } from "@/model/drawio/sequenceLayout";
    import { SEQ_LIFELINE_EXT_MAX, SEQ_MESSAGE_KINDS, SEQ_MESSAGE_LABEL_MAX, seqParticipantDisplayName } from "@/model/uml/sequence";
    import { applyMarquee, normalizeRect, seqMarqueeItems } from "@/model/uml/marquee";
    import type { SeqMultiItem } from "@/model/uml/multiSelection";
    import type { Model, SeqMessageKind, SequenceDiagram } from "@/model/uml/types";
    import type { SeqSelection } from "./display";
    import { clientToViewPoint, computePaper } from "./zoom";

    export interface SeqCreateMessageInput {
        kind: SeqMessageKind;
        fromId: string;
        toId: string;
        label: string;
        index: number;
    }

    let {
        diagram,
        model,
        selection,
        zoom,
        interactive,
        onSelect,
        onCreateMessage,
        onReorderParticipant,
        onReorderMessage,
        onResizeLifeline,
        onDraggingChange,
        onMultiChange,
        onMarqueeStart,
        onToast,
        multiSelection = null,
        areaW = 0,
        areaH = 0
    }: {
        diagram: SequenceDiagram;
        model: Model;
        selection: SeqSelection | null;
        zoom: number;
        /** 0.14.0 §27.2: measured canvas area (scrollEl.clientWidth / clientHeight); 0 = unmeasured → bare layout. */
        areaW?: number;
        areaH?: number;
        /** 0.15.0 §28.5–§28.6: active sequence multi-selection (≥ 2 items, last = primary) — members get `.is-multi`. */
        multiSelection?: SeqMultiItem[] | null;
        interactive: boolean;
        onSelect: (next: SeqSelection | null) => void;
        onCreateMessage: (input: SeqCreateMessageInput) => void;
        onReorderParticipant: (id: string, targetIndex: number) => void;
        onReorderMessage: (id: string, targetIndex: number) => void;
        /** 0.15.0 §28.3 (AC-529): lifeline end-cap drag released → new extension in px (0 = content bottom). */
        onResizeLifeline: (participantId: string, ext: number) => void;
        onDraggingChange: (dragging: boolean) => void;
        /** 0.15.0 §28.6 (AC-540): marquee release result (primary selection + multi set) written to the panel state. */
        onMultiChange?: (next: { selection: SeqMultiItem | null; multi: SeqMultiItem[] | null }) => void;
        /** 0.15.0 §28.6 (AC-544): a marquee activated (≥ 5px) → the panel clears its pointer timers. */
        onMarqueeStart?: () => void;
        onToast?: (message: string) => void;
    } = $props();

    const DRAFT_MSG_ID = "__seq-draft__";
    const DRAG_THRESHOLD = 5;

    type DragMode = "link" | "part" | "msg" | "lifelen";

    interface DragState {
        mode: DragMode;
        /** link: source participant; part / msg / lifelen: dragged object id. */
        id: string;
        startX: number;
        startY: number;
        active: boolean;
        /** Active-mode preview data (null when the pointer is outside a valid target). */
        targetIndex: number | null;
        insertIndex: number | null;
        dropY: number;
        /** lifelen (§28.3 / AC-529): extension at pointerdown and the transient preview value. */
        startExt: number;
        previewExt: number;
    }

    /**
     * 0.15.0 §28.6 (AC-540–AC-546): blank-canvas marquee selection. A press on blank canvas only
     * goes pending (`active: false`) — the selection is NOT cleared on pointerdown: a release < 5px
     * clears it, a move ≥ 5 client px activates the dashed rect (SVG view coordinates, `viewPoint`
     * includes the §27 paper pad) and gates Esc / Delete / F2 / undo-redo via `onDraggingChange`.
     * The release writes the multi-selection state via `applyMarquee` (additive = Shift held at
     * press). The model / undo stack are never touched.
     */
    interface MarqueeDragState {
        mode: "marquee";
        startX: number;
        startY: number;
        active: boolean;
        additive: boolean;
        /** Start corner in view (world) coordinates, fixed at press time (the rect must not drift). */
        vx0: number;
        vy0: number;
        /** Current pointer position in view (world) coordinates. */
        x: number;
        y: number;
    }

    type AnyDrag = DragState | MarqueeDragState;

    /** zoom guard shared by the lifeline-extension maths (non-positive zoom behaves as 1). */
    function zoomFactor(): number {
        return zoom > 0 ? zoom : 1;
    }

    /** Extension after a vertical screen delta: screen px ÷ zoom, rounded, clamped to [0, 4000] (AC-529). */
    function lifelineExtAt(startExt: number, clientY: number, startY: number): number {
        return Math.max(0, Math.min(SEQ_LIFELINE_EXT_MAX, Math.round(startExt + (clientY - startY) / zoomFactor())));
    }

    interface DraftState {
        kind: SeqMessageKind;
        fromId: string;
        toId: string;
        insertIndex: number;
        label: string;
        /** Drop point in screen coordinates (editor anchored at +6px). */
        pt: { x: number; y: number } | null;
    }

    let svgEl: SVGSVGElement | undefined = $state();
    let wrapEl: HTMLDivElement | undefined = $state();
    let editorEl: HTMLDivElement | undefined = $state();
    let editorInputEl: HTMLInputElement | undefined = $state();

    let drag = $state<AnyDrag | null>(null);
    let draft = $state<DraftState | null>(null);
    let chainFrom = $state<string | null>(null);
    /** Editor position relative to the wrap (SVG top-left), in CSS pixels. */
    let editorPos = $state({ left: 0, top: 0, maxWidth: 380 });
    let editorError = $state(false);

    /** Committed diagram layout (hit-tests + insertion math always use the real diagram). */
    const baseLayout = $derived(computeSequenceLayout(diagram, model));

    function draftMessage(dr: DraftState) {
        return {
            id: DRAFT_MSG_ID,
            kind: dr.kind === "reply" && dr.fromId === dr.toId ? ("sync" as const) : dr.kind,
            fromId: dr.fromId,
            toId: dr.toId,
            label: dr.label.trim() === "" ? "……" : dr.label
        };
    }

    /** Diagram rendered by the SVG: drag preview, else the draft row, else the committed diagram. */
    const shownDiagram = $derived.by<SequenceDiagram>(() => {
        const d = drag;
        if (d && d.active && d.mode !== "marquee") {
            if (d.mode === "link") {
                if (d.targetIndex === null || d.insertIndex === null) {
                    return diagram;
                }
                const to = diagram.participants[d.targetIndex];
                if (!to) {
                    return diagram;
                }
                const msgs = diagram.messages.slice();
                msgs.splice(Math.max(0, Math.min(msgs.length, d.insertIndex)), 0, {
                    id: DRAFT_MSG_ID,
                    kind: "sync",
                    fromId: d.id,
                    toId: to.id,
                    label: "……"
                });
                return { ...diagram, messages: msgs };
            }
            if (d.mode === "lifelen") {
                // §28.3 / AC-530: transient extension on the dragged participant only — shownLayout
                // (lifelineEnd / height / paper) follows live; the committed diagram is untouched.
                const list = diagram.participants.map((p) => {
                    if (p.id !== d.id) {
                        return p;
                    }
                    const next = { ...p };
                    if (d.previewExt > 0) {
                        next.lifelineExt = d.previewExt;
                    } else {
                        delete next.lifelineExt;
                    }
                    return next;
                });
                return { ...diagram, participants: list };
            }
            if (d.mode === "part") {
                if (d.targetIndex === null) {
                    return diagram;
                }
                const from = diagram.participants.findIndex((p) => p.id === d.id);
                if (from < 0) {
                    return diagram;
                }
                const list = diagram.participants.slice();
                const [moved] = list.splice(from, 1);
                const to = Math.max(0, Math.min(list.length, d.targetIndex));
                if (to === from) {
                    return diagram;
                }
                list.splice(to, 0, moved);
                return { ...diagram, participants: list };
            }
            if (d.targetIndex === null) {
                return diagram;
            }
            const from = diagram.messages.findIndex((m) => m.id === d.id);
            if (from < 0) {
                return diagram;
            }
            const list = diagram.messages.slice();
            const [moved] = list.splice(from, 1);
            const to = Math.max(0, Math.min(list.length, d.targetIndex));
            if (to === from) {
                return diagram;
            }
            list.splice(to, 0, moved);
            return { ...diagram, messages: list };
        }
        const dr = draft;
        if (dr) {
            const msgs = diagram.messages.slice();
            msgs.splice(Math.max(0, Math.min(msgs.length, dr.insertIndex)), 0, draftMessage(dr));
            return { ...diagram, messages: msgs };
        }
        return diagram;
    });

    const shownLayout: SequenceLayout = $derived(shownDiagram === diagram ? baseLayout : computeSequenceLayout(shownDiagram, model));
    /**
     * 0.14.0 §27.2 (AC-504–507 / AC-510): the white paper drawn behind the sequence diagram, computed
     * from the layout actually being rendered (drag / draft preview included), the measured canvas
     * area and the zoom. Unmeasured (area 0) → bare layout, identical to 0.13.0.
     */
    const paper = $derived(computePaper(shownLayout.width, shownLayout.height, areaW, areaH, zoom));

    const anyTransient = $derived((drag !== null && drag.active) || draft !== null || chainFrom !== null);
    let lastReportedDragging = false;
    $effect(() => {
        const active = anyTransient;
        if (active !== lastReportedDragging) {
            lastReportedDragging = active;
            onDraggingChange(active);
        }
    });

    function f1(value: number): number {
        const rounded = Math.round(value * 10) / 10;
        return Object.is(rounded, -0) ? 0 : rounded;
    }

    /** 0.15.0 §28.5 (AC-540): true while a sequence multi-selection (≥ 2) is active. */
    const multiOn = $derived(multiSelection !== null && multiSelection.length >= 2);

    /** 0.15.0 §28.5 (AC-540): every multi-selected item gets the single-selection highlight. */
    function isMultiMember(type: SeqMultiItem["type"], id: string): boolean {
        return multiOn && (multiSelection ?? []).some((it) => it.type === type && it.id === id);
    }

    /** 0.10.0 §23.2.7 / 0.15.0 §28.5: single selection or a member of the active multi-selection. */
    function isSelected(type: SeqSelection["type"], id: string): boolean {
        return (selection !== null && selection.type === type && selection.id === id) || isMultiMember(type as SeqMultiItem["type"], id);
    }

    function viewPoint(clientX: number, clientY: number): { x: number; y: number } {
        const svg = svgEl;
        if (!svg) {
            return { x: 0, y: 0 };
        }
        return clientToViewPoint(svg.getBoundingClientRect(), zoom, baseLayout.width, clientX, clientY, paper.padX, paper.padY);
    }

    /** 0.15.0 §28.6: current marquee rect in view coordinates (null while pending / inactive). */
    const marqueeRect = $derived.by(() => {
        if (!drag || drag.mode !== "marquee" || !drag.active) {
            return null;
        }
        return normalizeRect(drag.vx0, drag.vy0, drag.x, drag.y);
    });

    /**
     * 0.15.0 §28.13 (AC-553 / AC-554): row band of the selected message — drawn under the message
     * layer, content width (baseLayout.width), 28 high centred on the row. Never shown while the
     * message is being dragged (the insert row takes over) nor while a marquee multi-selection is
     * active (another object / blank / Esc / multi → no row band).
     */
    const rowHl = $derived.by(() => {
        const sel = selection;
        if (!sel || sel.type !== "seqMessage" || multiOn) {
            return null;
        }
        if (drag && drag.mode === "msg" && drag.active) {
            return null;
        }
        const ry = baseLayout.rowY.get(sel.id);
        if (ry === undefined) {
            return null;
        }
        return { id: sel.id, y: ry - 14 };
    });

    /** 0.15.0 §28.6: starts a pending marquee (not a drag yet) — listeners live on window. */
    function startMarquee(event: PointerEvent, additive: boolean): void {
        const start = viewPoint(event.clientX, event.clientY);
        drag = { mode: "marquee", startX: event.clientX, startY: event.clientY, active: false, additive, vx0: start.x, vy0: start.y, x: start.x, y: start.y };
        addDragListeners();
        if (additive) {
            event.preventDefault();
        }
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

    function onWindowPointerMove(e: PointerEvent): void {
        const d = drag;
        if (!d) {
            return;
        }
        const dx = e.clientX - d.startX;
        const dy = e.clientY - d.startY;
        if (d.mode === "marquee") {
            // 0.15.0 §28.6 (AC-541 / AC-546): threshold in CLIENT px; the rect is drawn in view coords
            // (viewPoint carries the §27 paper pad).
            if (!d.active) {
                if (Math.hypot(dx, dy) < DRAG_THRESHOLD) {
                    return;
                }
                d.active = true;
                onMarqueeStart?.();
            }
            const mv = viewPoint(e.clientX, e.clientY);
            d.x = mv.x;
            d.y = mv.y;
            drag = { ...d };
            return;
        }
        if (!d.active) {
            if (Math.hypot(dx, dy) < DRAG_THRESHOLD) {
                return; // < 5px still counts as a click
            }
            d.active = true;
        }
        if (d.mode === "lifelen") {
            // §28.3: only the screen delta ÷ zoom — never the view-point y difference — so a paper
            // height change (padY) during the preview can never feed back into the extension.
            d.previewExt = lifelineExtAt(d.startExt, e.clientY, d.startY);
            drag = { ...d };
            return;
        }
        const v = viewPoint(e.clientX, e.clientY);
        if (d.mode === "link") {
            const ti = seqParticipantIndexAtPoint(baseLayout, v);
            const ii = ti === null ? null : seqInsertIndexAtY(baseLayout, v.y);
            // #173 ② debounce: rewrite drag state only when something VISIBLY changed — an
            // unchanged target/insert index must not retrigger shownDiagram → shownLayout → SVG.
            if (ti === d.targetIndex && ii === d.insertIndex) {
                return;
            }
            d.targetIndex = ti;
            d.insertIndex = ii;
            d.dropY = v.y;
        } else if (d.mode === "part") {
            const ti = seqParticipantIndexAtX(baseLayout, v.x, "nearest");
            if (ti === d.targetIndex) {
                return;
            }
            d.targetIndex = ti;
        } else {
            const ti = seqReorderIndexByY(baseLayout, v.y, d.id);
            // §28.13 D / AC-555: dropY only feeds the insert marker; the row preview follows
            // targetIndex. Skip the state write (and the full relayout) while it is unchanged.
            if (ti === d.targetIndex) {
                return;
            }
            d.targetIndex = ti;
            d.dropY = v.y;
        }
        drag = { ...d };
    }

    function onWindowPointerUp(e: PointerEvent): void {
        const d = drag;
        if (!d) {
            return;
        }
        if (d.mode === "marquee") {
            // 0.15.0 §28.6 (AC-540–AC-544): pending < 5px release = blank click (clears selection
            // unless Shift was held); active release writes applyMarquee(base, hits, additive).
            removeDragListeners();
            drag = null;
            if (!d.active) {
                if (!d.additive) {
                    onSelect(null);
                }
                return;
            }
            const b = viewPoint(e.clientX, e.clientY);
            const rect = normalizeRect(d.vx0, d.vy0, b.x, b.y);
            const base = d.additive ? (multiSelection ?? []) : null;
            const hits = seqMarqueeItems(diagram, baseLayout, rect);
            const res = applyMarquee<SeqMultiItem>(base, hits, d.additive);
            onMultiChange?.(res);
            if (res.selection === null) {
                onToast?.(t("toastMarqueeEmpty"));
            } else {
                onToast?.(tf("toastMarqueeSelected", { n: Math.max(1, res.multi?.length ?? 1) }));
            }
            return;
        }
        drag = null;
        removeDragListeners();
        if (!d.active) {
            return; // click: selection only
        }
        if (d.mode === "lifelen") {
            // §28.3 / AC-529: one commit on release (ModelPanel: one store.update = one undo step).
            onResizeLifeline(d.id, lifelineExtAt(d.startExt, e.clientY, d.startY));
            return;
        }
        const v = viewPoint(e.clientX, e.clientY);
        if (d.mode === "link") {
            const ti = seqParticipantIndexAtPoint(baseLayout, v);
            const target = ti === null ? undefined : diagram.participants[ti];
            if (ti === null || !target) {
                onToast?.(t("seqDropLinkHint"));
                return;
            }
            const insertIndex = seqInsertIndexAtY(baseLayout, v.y);
            openDraft({ kind: "sync", fromId: d.id, toId: target.id, insertIndex, label: "", pt: { x: e.clientX, y: e.clientY } });
            return;
        }
        if (d.mode === "part") {
            const ti = seqParticipantIndexAtX(baseLayout, v.x, "nearest");
            if (ti !== null) {
                onReorderParticipant(d.id, ti);
            }
            return;
        }
        if (diagram.messages.some((m) => m.id === d.id)) {
            onReorderMessage(d.id, seqReorderIndexByY(baseLayout, v.y, d.id));
        }
    }

    function onWindowPointerCancel(): void {
        // AC-499: pointercancel cancels like Esc (no toast).
        cancelDrag();
    }

    function onWindowBlur(): void {
        if (drag || draft || chainFrom !== null) {
            cancelDrag();
        }
    }

    /** Esc / view switch / project switch / unmount: abandon all transient states without writing. */
    export function cancelDrag(): void {
        removeDragListeners();
        drag = null;
        draft = null;
        editorError = false;
        chainFrom = null;
    }

    /** AC-497 Esc order: draft first (chain survives), then drag / chain. Returns true when something was cancelled. */
    export function cancelEsc(): boolean {
        if (draft) {
            cancelDraft();
            return true;
        }
        if (drag || chainFrom !== null) {
            cancelDrag();
            return true;
        }
        return false;
    }

    /** AC-497: which transient state is active (for the undo gate: chain ends on undo, drag / draft block it). */
    export function transientKind(): "none" | "drag" | "draft" | "chain" {
        if (draft) {
            return "draft";
        }
        if (drag) {
            return "drag";
        }
        if (chainFrom !== null) {
            return "chain";
        }
        return "none";
    }

    /** AC-489: selecting another object ends the chain and closes an open draft (no commit). */
    export function cancelForSelection(): void {
        if (draft) {
            cancelDraft();
        }
        if (chainFrom !== null && drag === null) {
            chainFrom = null;
        }
    }

    /** AC-489: end chained linking only (the selection is being changed by the panel). */
    export function endChainForSelection(): void {
        if (chainFrom !== null && draft === null && drag === null) {
            chainFrom = null;
        }
    }

    /** AC-489: undo while chained ends the chain (the undo key itself is gated by ModelPanel). */
    export function endChain(): void {
        if (chainFrom !== null && draft === null && drag === null) {
            chainFrom = null;
        }
    }

    /** AC-491 「＋ 下一条 →」: enter chained linking from the selected message's receiver. */
    export function startChain(participantId: string): void {
        if (!diagram.participants.some((p) => p.id === participantId)) {
            return;
        }
        removeDragListeners();
        drag = null;
        draft = null;
        editorError = false;
        chainFrom = participantId;
    }

    /** AC-491 「＋ 返回」: open a reply draft inserted right after `afterMessageId`. */
    export function openReplyDraft(afterMessageId: string): void {
        const index = diagram.messages.findIndex((m) => m.id === afterMessageId);
        const message = index >= 0 ? diagram.messages[index] : undefined;
        if (!message || message.fromId === message.toId) {
            return;
        }
        removeDragListeners();
        drag = null;
        openDraft({ kind: "reply", fromId: message.toId, toId: message.fromId, insertIndex: index + 1, label: "", pt: null });
    }

    // ---- Draft editor ----

    function openDraft(state: DraftState): void {
        draft = state;
        editorError = false;
        void tick().then(() => {
            positionEditor();
            editorInputEl?.focus();
        });
    }

    /** Places the editor at drop point + 6px (screen coords), clamped inside the scroll container (8px margin). */
    function positionEditor(): void {
        const ed = editorEl;
        const scroller = wrapEl?.closest(".uml-canvas-scroll") as HTMLElement | null;
        const dr = draft;
        if (!ed || !scroller || !wrapEl || !dr) {
            return;
        }
        const sr = scroller.getBoundingClientRect();
        const wr = wrapEl.getBoundingClientRect();
        const pad = 8;
        const visL = sr.left + pad;
        const visR = sr.right - pad;
        const visT = sr.top + pad;
        const visB = sr.bottom - pad;
        const maxWidth = Math.max(160, Math.round(visR - visL));
        ed.style.maxWidth = `${maxWidth}px`;
        let left = 0;
        let top = 0;
        for (let pass = 0; pass < 2; pass += 1) {
            const ew = ed.offsetWidth || 380;
            const eh = ed.offsetHeight || 74;
            let vx: number;
            let vy: number;
            if (dr.pt) {
                vx = dr.pt.x + 6;
                vy = dr.pt.y + 6;
            } else {
                vx = visL + Math.max(0, (visR - visL - ew) / 2);
                vy = visT + 24;
            }
            const minX = visL;
            const maxX = Math.max(minX, visR - ew);
            const minY = visT;
            const maxY = Math.max(minY, visB - eh);
            vx = Math.max(minX, Math.min(vx, maxX));
            vy = Math.max(minY, Math.min(vy, maxY));
            left = Math.round(vx - wr.left);
            top = Math.round(vy - wr.top);
        }
        editorPos = { left, top, maxWidth };
    }

    function cancelDraft(): void {
        draft = null;
        editorError = false;
    }

    function commitDraft(via: "enter" | "ok" | "blur"): void {
        const dr = draft;
        if (!dr) {
            return;
        }
        const text = dr.label.trim();
        if (text === "") {
            if (via === "blur") {
                cancelDraft();
                return;
            }
            editorError = true;
            editorInputEl?.focus();
            return;
        }
        if (dr.kind === "reply" && dr.fromId === dr.toId) {
            onToast?.(t("seqMsgReplySelfToast"));
            return;
        }
        const wasChain = chainFrom !== null;
        draft = null;
        editorError = false;
        onCreateMessage({ kind: dr.kind, fromId: dr.fromId, toId: dr.toId, label: text, index: dr.insertIndex });
        if (via === "enter" || wasChain) {
            // Chained linking continues from the new message's receiver (AC-489).
            chainFrom = dr.toId;
        }
    }

    function onEditorKeyDown(event: KeyboardEvent): void {
        if (event.isComposing || event.keyCode === 229) {
            return; // IME composition: Enter confirms the candidate, not the draft
        }
        if (event.key === "Enter") {
            event.preventDefault();
            commitDraft("enter");
        } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            cancelDraft();
        }
    }

    function onEditorBlur(): void {
        setTimeout(() => {
            if (!draft) {
                return;
            }
            const active = document.activeElement as HTMLElement | null;
            if (active && typeof active.closest === "function" && active.closest("[data-testid='seq-draft-editor']")) {
                return;
            }
            if (draft.label.trim() !== "") {
                commitDraft("blur");
            } else {
                cancelDraft();
            }
        }, 80);
    }

    function onEditorKindChange(event: Event): void {
        const select = event.currentTarget as HTMLSelectElement;
        const dr = draft;
        if (!dr) {
            return;
        }
        const next = select.value as SeqMessageKind;
        if (next === "reply" && dr.fromId === dr.toId) {
            onToast?.(t("seqMsgReplySelfToast"));
            select.value = dr.kind;
            return;
        }
        dr.kind = next;
        draft = { ...dr };
    }

    function onEditorInput(event: Event): void {
        const input = event.currentTarget as HTMLInputElement;
        let value = input.value;
        const chars = Array.from(value);
        if (chars.length > SEQ_MESSAGE_LABEL_MAX) {
            value = chars.slice(0, SEQ_MESSAGE_LABEL_MAX).join("");
            input.value = value;
        }
        const dr = draft;
        if (!dr) {
            return;
        }
        dr.label = value;
        if (value.trim() !== "") {
            editorError = false;
        }
        draft = { ...dr };
    }

    // ---- Pointer down on the SVG ----

    /** A press anywhere in the wrap that did not land on the SVG (canvas padding around the paper). */
    function onWrapPointerDown(event: PointerEvent): void {
        if (event.button !== 0 || event.target !== wrapEl) {
            return;
        }
        if (draft) {
            editorInputEl?.blur();
            return;
        }
        if (chainFrom !== null) {
            chainFrom = null;
            onSelect(null);
            return;
        }
        if (interactive) {
            // 0.15.0 §28.6 (AC-541): blank press on the wrap behaves like the SVG blank: pending
            // marquee, cleared on a < 5px release (Shift + blank drag adds to the selection).
            startMarquee(event, event.shiftKey);
        }
    }

    function onSvgPointerDown(event: PointerEvent): void {
        if (event.button !== 0) {
            return;
        }
        const target = event.target as Element | null;
        if (!target || typeof target.closest !== "function") {
            return;
        }
        // Draft open: clicking the canvas blurs the editor (commit / cancel rules).
        if (draft) {
            editorInputEl?.blur();
            return;
        }
        // Chained mode: clicking or dragging any lifeline / header opens the next draft (appended).
        if (chainFrom !== null) {
            const pidEl = target.closest("[data-seq-participant],[data-seq-lifeline-hit]");
            const pid = pidEl
                ? (pidEl.getAttribute("data-seq-participant") ?? pidEl.getAttribute("data-seq-lifeline-hit") ?? "")
                : "";
            if (pid !== "" && diagram.participants.some((p) => p.id === pid)) {
                event.preventDefault();
                openDraft({
                    kind: "sync",
                    fromId: chainFrom,
                    toId: pid,
                    insertIndex: diagram.messages.length,
                    label: "",
                    pt: { x: event.clientX, y: event.clientY }
                });
                return;
            }
            // Anything else (blank / message / note) ends the chain and clears the selection (AC-489).
            event.preventDefault();
            chainFrom = null;
            onSelect(null);
            return;
        }
        if (!interactive) {
            return;
        }
        // §28.3 / AC-528: the lifeline end cap wins over the 12px hit band / header / message,
        // so the cap only takes the last 10 view px and the rest of the lifeline still links.
        // §28.13 B / AC-551: the message (12px hit band / label plate / arrow) now wins over the
        // lifeline hit band / header: eEl → mEl → pEl / lEl → note.
        const eEl = target.closest("[data-seq-lifeline-end]");
        const mEl = target.closest("[data-seq-message],[data-seq-label]");
        const pEl = target.closest("[data-seq-participant]");
        const lEl = target.closest("[data-seq-lifeline-hit]");
        const nEl = target.closest("[data-seq-note]");
        const pid = pEl ? (pEl.getAttribute("data-seq-participant") ?? "") : lEl ? (lEl.getAttribute("data-seq-lifeline-hit") ?? "") : "";

        if (eEl) {
            const capId = eEl.getAttribute("data-seq-lifeline-end") ?? "";
            const cp = diagram.participants.find((p) => p.id === capId);
            if (cp) {
                event.preventDefault();
                onSelect({ type: "seqParticipant", id: capId });
                const startExt = cp.lifelineExt ?? 0;
                drag = { mode: "lifelen", id: capId, startX: event.clientX, startY: event.clientY, active: false, targetIndex: null, insertIndex: null, dropY: 0, startExt, previewExt: startExt };
                addDragListeners();
                return;
            }
        }
        if (mEl) {
            event.preventDefault();
            const mid = mEl.getAttribute("data-seq-message") ?? mEl.getAttribute("data-seq-label") ?? "";
            onSelect({ type: "seqMessage", id: mid });
            drag = { mode: "msg", id: mid, startX: event.clientX, startY: event.clientY, active: false, targetIndex: null, insertIndex: null, dropY: 0, startExt: 0, previewExt: 0 };
            addDragListeners();
            return;
        }
        if (pid !== "") {
            event.preventDefault();
            onSelect({ type: "seqParticipant", id: pid });
            const mode: DragMode = pEl ? "part" : "link";
            drag = { mode, id: pid, startX: event.clientX, startY: event.clientY, active: false, targetIndex: null, insertIndex: null, dropY: 0, startExt: 0, previewExt: 0 };
            addDragListeners();
            return;
        }
        if (nEl) {
            onSelect({ type: "seqNote", id: nEl.getAttribute("data-seq-note") ?? "" });
            event.preventDefault();
            return;
        }
        // 0.15.0 §28.6 (AC-541 / AC-542 / AC-543): a blank press only goes pending — the selection
        // is cleared on a < 5px release (or replaced by the marquee hits on an active drag), never
        // on pointerdown. Shift + blank drag = additive marquee; Shift + blank click = unchanged.
        startMarquee(event, event.shiftKey);
    }

    /** Arrow head at the end of a message polyline: sync = filled triangle (10×4.6), async / reply = open 9px chevron. */
    function arrowPoints(pts: { x: number; y: number }[], kind: string): { tip: { x: number; y: number }; p1: { x: number; y: number }; p2: { x: number; y: number } } {
        const b = pts[pts.length - 1];
        const a = pts[pts.length - 2] ?? b;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dd = Math.hypot(dx, dy) || 1;
        const ux = dx / dd;
        const uy = dy / dd;
        const L = kind === "sync" ? 10 : 9;
        const W = 4.6;
        const bx = b.x - ux * L;
        const by = b.y - uy * L;
        return {
            tip: b,
            p1: { x: bx - uy * W, y: by + ux * W },
            p2: { x: bx + uy * W, y: by - ux * W }
        };
    }

    // ---- Ghost / overlay geometry ----
    const ghostLink = $derived.by(() => {
        const d = drag;
        if (!d || !d.active || d.mode !== "link" || d.targetIndex === null) {
            return null;
        }
        const fromIndex = diagram.participants.findIndex((p) => p.id === d.id);
        const to = diagram.participants[d.targetIndex];
        if (fromIndex < 0 || !to) {
            return null;
        }
        const x1 = baseLayout.lifelineX[fromIndex];
        const x2 = baseLayout.lifelineX[d.targetIndex];
        const hb = baseLayout.headerBoxes[to.id];
        return {
            x1,
            x2,
            y: d.dropY,
            hl: {
                x: x1 + 8,
                y: hb ? hb.y - 4 : 0,
                w: Math.max(4, Math.abs(x2 - x1) - 16),
                h: Math.max(20, (shownLayout.lifelineEnd[to.id] ?? shownLayout.lifelineBottom) - (hb ? hb.y : 0) + 4)
            }
        };
    });
    const ghostPart = $derived.by(() => {
        const d = drag;
        if (!d || !d.active || d.mode !== "part" || d.targetIndex === null) {
            return null;
        }
        const n = baseLayout.lifelineX.length;
        if (n === 0) {
            return null;
        }
        const cx = baseLayout.lifelineX[Math.max(0, Math.min(n - 1, d.targetIndex))];
        const at = diagram.participants[Math.max(0, Math.min(n - 1, d.targetIndex))];
        const end = at ? (shownLayout.lifelineEnd[at.id] ?? shownLayout.lifelineBottom) : shownLayout.lifelineBottom;
        return { cx, y1: baseLayout.headerY - 4, y2: end };
    });
    const ghostMsg = $derived.by(() => {
        const d = drag;
        if (!d || !d.active || d.mode !== "msg" || d.targetIndex === null) {
            return null;
        }
        // §28.13 D / AC-555: the target row = the dragged message's row in the PREVIEW layout
        // (shownLayout follows shownDiagram, which already has the message at targetIndex).
        const ry = shownLayout.rowY.get(d.id);
        if (typeof ry !== "number") {
            return null;
        }
        return { y: ry - 14, width: baseLayout.width };
    });

    /**
     * 0.15.0 §28.3 / AC-527: the lifeline end cap — drawn only for the selected participant
     * while interactive, not drafting and not chained. It stays visible during its own lifelen
     * drag (the panel's interactive flag is false while dragging) so the knob follows the pointer.
     */
    const lifelineCap = $derived.by(() => {
        const sel = selection;
        if (!sel || sel.type !== "seqParticipant") {
            return null;
        }
        if (draft !== null || chainFrom !== null || multiOn) {
            return null;
        }
        const ownLifelenDrag = drag !== null && drag.mode === "lifelen";
        if (!interactive && !ownLifelenDrag) {
            return null;
        }
        if (!shownDiagram.participants.some((p) => p.id === sel.id)) {
            return null;
        }
        const box = shownLayout.headerBoxes[sel.id];
        if (!box) {
            return null;
        }
        const cy = shownLayout.lifelineEnd[sel.id] ?? shownLayout.lifelineBottom;
        return { id: sel.id, cx: box.cx, cy };
    });

    function participantName(id: string): string {
        const p = diagram.participants.find((item) => item.id === id);
        return p ? seqParticipantDisplayName(model, p) : "?";
    }
    const draftFromName = $derived(draft ? participantName(draft.fromId) : "");
    const draftToName = $derived(draft ? participantName(draft.toId) : "");
    const draftIsSelf = $derived(draft !== null && draft.fromId === draft.toId);

    // ---- Draft editor positioning on scroll / resize ----
    function onScrollOrResize(): void {
        if (draft) {
            positionEditor();
        }
    }

    onMount(() => {
        const scroller = svgEl?.closest(".uml-canvas-scroll") as HTMLElement | null;
        scroller?.addEventListener("scroll", onScrollOrResize, { passive: true });
        window.addEventListener("resize", onScrollOrResize);
        window.addEventListener("blur", onWindowBlur);
        return () => {
            scroller?.removeEventListener("scroll", onScrollOrResize);
            window.removeEventListener("resize", onScrollOrResize);
            window.removeEventListener("blur", onWindowBlur);
            removeDragListeners();
            if (lastReportedDragging) {
                lastReportedDragging = false;
                onDraggingChange(false);
            }
        };
    });

    // A zoom change interrupts transient gestures (same rule as UseCaseCanvas / ClassPreview).
    let zoomReady = false;
    $effect(() => {
        const z = zoom;
        if (!zoomReady) {
            zoomReady = true;
            return;
        }
        void z;
        // Only a zoom CHANGE cancels: read the transient states untracked so setting `drag` on
        // pointerdown does not re-run this effect and cancel itself.
        if (untrack(() => drag !== null || draft !== null || chainFrom !== null)) {
            cancelDrag();
        }
    });
</script>

<div class="uml-seq-wrap" bind:this={wrapEl} class:is-dragging={drag !== null && drag.active && drag.mode !== "marquee"} class:is-marquee={drag !== null && drag.active && drag.mode === "marquee"} class:is-chaining={chainFrom !== null} role="presentation" onpointerdown={onWrapPointerDown}>
    <svg
        bind:this={svgEl}
        class="uml-diagram uml-seq-diagram"
        xmlns="http://www.w3.org/2000/svg"
        role="img"
        aria-label={t("seqCanvasAria")}
        viewBox={`${-paper.padX} ${-paper.padY} ${paper.viewW} ${paper.viewH}`}
        width={paper.screenW}
        height={paper.screenH}
        style={`width:${paper.screenW}px;height:${paper.screenH}px`}
        onpointerdown={onSvgPointerDown}
        ondragstart={(event) => event.preventDefault()}
        oncontextmenu={(event) => event.preventDefault()}
    >
        <!-- 0) Drop-target column highlight (link drag) -->
        {#if ghostLink}
            <rect
                class="uml-seq-col-hl"
                data-testid="seq-drop-target"
                x={f1(ghostLink.hl.x)}
                y={f1(ghostLink.hl.y)}
                width={f1(ghostLink.hl.w)}
                height={f1(ghostLink.hl.h)}
                fill="#2563eb"
                fill-opacity="0.08"
                pointer-events="none"
            />
        {/if}

        <!-- 1) Lifelines -->
        {#each shownDiagram.participants as participant (participant.id)}
            {@const box = shownLayout.headerBoxes[participant.id]}
            {#if box}
                <line
                    class="uml-seq-lifeline"
                    data-seq-lifeline={participant.id}
                    x1={f1(box.cx)}
                    y1={f1(shownLayout.headerBottom)}
                    x2={f1(box.cx)}
                    y2={f1(shownLayout.lifelineEnd[participant.id] ?? shownLayout.lifelineBottom)}
                    stroke="#6c8ebf"
                    stroke-width="1.2"
                    stroke-dasharray="6 4"
                    pointer-events="none"
                />
            {/if}
        {/each}

        <!-- 1b) Lifeline transparent hit bands (12px) — start of a link drag -->
        {#each shownDiagram.participants as participant (participant.id)}
            {@const box = shownLayout.headerBoxes[participant.id]}
            {#if box}
                <line
                    class="uml-seq-lifeline-hit"
                    data-seq-lifeline-hit={participant.id}
                    x1={f1(box.cx)}
                    y1={f1(shownLayout.headerBottom)}
                    x2={f1(box.cx)}
                    y2={f1(shownLayout.lifelineEnd[participant.id] ?? shownLayout.lifelineBottom)}
                    stroke="transparent"
                    stroke-width="12"
                    fill="none"
                    pointer-events="stroke"
                />
            {/if}
        {/each}

        <!-- 2) Activation bars (derived from message order) -->
        {#each shownLayout.activations as act (act.id)}
            <rect
                class="uml-seq-activation"
                data-seq-activation={act.opener}
                x={f1(act.x)}
                y={f1(act.y)}
                width={f1(act.w)}
                height={f1(act.h)}
                fill="#ffffff"
                stroke="#6c8ebf"
                stroke-width="1"
                pointer-events="none"
            />
        {/each}

        <!-- 2b) 0.15.0 §28.13 / AC-553: selected message row band (under the message layer, content width) -->
        {#if rowHl}
            <rect
                class="seq-row-hl"
                data-seq-row-hl={rowHl.id}
                x="0"
                y={f1(rowHl.y)}
                width={f1(baseLayout.width)}
                height="28"
                rx="4"
                fill="#2563eb"
                fill-opacity="0.08"
                pointer-events="none"
            />
        {/if}

        <!-- 3) Messages (line + arrow head) -->
        {#each shownDiagram.messages as message (message.id)}
            {@const geo = shownLayout.messageGeo[message.id]}
            {#if geo}
                {@const isDraft = message.id === DRAFT_MSG_ID}
                {@const on = isDraft || isSelected("seqMessage", message.id)}
                {@const color = on ? "#2563eb" : "#475569"}
                {@const arrow = arrowPoints(geo.pts, message.kind)}
                {@const pointsStr = geo.pts.map((p) => `${f1(p.x)},${f1(p.y)}`).join(" ")}
                <g
                    class="uml-seq-message"
                    class:is-selected={on}
                    class:is-multi={isMultiMember("seqMessage", message.id)}
                    class:is-draft={isDraft}
                    data-seq-message={isDraft ? undefined : message.id}
                    data-seq-draft-message={isDraft ? "1" : undefined}
                    data-seq-kind={message.kind}
                >
                    {#if !isDraft}
                        <polyline
                            class="uml-seq-msg-hit"
                            points={pointsStr}
                            fill="none"
                            stroke="transparent"
                            stroke-width="12"
                            pointer-events="stroke"
                        />
                    {/if}
                    <polyline
                        class="uml-seq-msg-line"
                        points={pointsStr}
                        fill="none"
                        stroke={color}
                        stroke-width={on ? 2 : 1.5}
                        stroke-dasharray={message.kind === "reply" ? "6 4" : undefined}
                        pointer-events="none"
                    />
                    {#if message.kind === "sync"}
                        <polygon
                            class="uml-seq-arrow"
                            points={`${f1(arrow.tip.x)},${f1(arrow.tip.y)} ${f1(arrow.p1.x)},${f1(arrow.p1.y)} ${f1(arrow.p2.x)},${f1(arrow.p2.y)}`}
                            fill={color}
                            pointer-events="none"
                        />
                    {:else}
                        <path
                            class="uml-seq-arrow"
                            d={`M${f1(arrow.p1.x)} ${f1(arrow.p1.y)} L${f1(arrow.tip.x)} ${f1(arrow.tip.y)} L${f1(arrow.p2.x)} ${f1(arrow.p2.y)}`}
                            fill="none"
                            stroke={color}
                            stroke-width="1.5"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            pointer-events="none"
                        />
                    {/if}
                </g>
            {/if}
        {/each}

        <!-- 4) Message label plates (top-most hit target for their message) -->
        {#each shownDiagram.messages as message (message.id)}
            {@const geo = shownLayout.messageGeo[message.id]}
            {#if geo}
                {@const lg = geo.label}
                {@const isDraft = message.id === DRAFT_MSG_ID}
                {@const on = isDraft || isSelected("seqMessage", message.id)}
                <g
                    class="uml-seq-label"
                    class:is-selected={on}
                    class:is-multi={isMultiMember("seqMessage", message.id)}
                    data-seq-label={isDraft ? undefined : message.id}
                    pointer-events={isDraft ? "none" : "all"}
                >
                    <rect x={f1(lg.x)} y={f1(lg.y)} width={f1(lg.w)} height={f1(lg.h)} rx="3" fill="#ffffff" fill-opacity="0.92" pointer-events={isDraft ? "none" : "all"} />
                    <text
                        x={f1(lg.x + lg.w / 2)}
                        y={f1(lg.y + lg.h / 2 + 0.5)}
                        text-anchor="middle"
                        dominant-baseline="central"
                        font-size={SEQ_GEOM.LABEL_FS}
                        font-weight="700"
                        fill={on ? "#2563eb" : "#334155"}
                    >{fitText(lg.text, SEQ_GEOM.LABEL_FS, lg.w - 6)}</text>
                </g>
            {/if}
        {/each}

        <!-- 5) Participant header boxes -->
        {#each shownDiagram.participants as participant (participant.id)}
            {@const box = shownLayout.headerBoxes[participant.id]}
            {#if box}
                {@const on = isSelected("seqParticipant", participant.id)}
                <g class="uml-seq-participant" class:is-selected={on} class:is-multi={isMultiMember("seqParticipant", participant.id)} data-seq-participant={participant.id}>
                    <rect
                        class="uml-seq-participant-box"
                        x={f1(box.x)}
                        y={f1(box.y)}
                        width={f1(box.w)}
                        height={f1(box.h)}
                        rx="7"
                        fill="#dae8fc"
                        stroke={on ? "#2563eb" : "#6c8ebf"}
                        stroke-width={on ? 2.2 : 1.5}
                    />
                    <text
                        class="uml-seq-participant-name"
                        x={f1(box.cx)}
                        y={f1(box.y + box.h / 2 + 0.5)}
                        text-anchor="middle"
                        dominant-baseline="central"
                        font-size={SEQ_GEOM.HEADER_FS}
                        font-weight="600"
                        fill="#1f2328"
                    >{fitText(seqParticipantDisplayName(model, participant), SEQ_GEOM.HEADER_FS, box.w - 12)}</text>
                </g>
            {/if}
        {/each}

        <!-- 6) Notes (purple sticky notes) -->
        {#each shownDiagram.notes ?? [] as note (note.id)}
            {@const geo = shownLayout.noteGeo[note.id]}
            {#if geo}
                {@const on = isSelected("seqNote", note.id)}
                <g class="uml-seq-note" class:is-selected={on} class:is-multi={isMultiMember("seqNote", note.id)} data-seq-note={note.id}>
                    <rect
                        class="uml-seq-note-box"
                        x={f1(geo.x)}
                        y={f1(geo.y)}
                        width={f1(geo.w)}
                        height={f1(geo.h)}
                        rx="6"
                        fill="#f5f0ff"
                        stroke={on ? "#2563eb" : "#9c85d6"}
                        stroke-width={on ? 2 : 1.2}
                    />
                    {#each geo.lines as line, index (index)}
                        <text
                            x={f1(geo.x + NOTE_GEOM.PAD_X)}
                            y={f1(geo.y + NOTE_GEOM.PAD_Y + index * NOTE_GEOM.LINE_H + 12)}
                            font-size={NOTE_GEOM.FS}
                            fill="#4a3a7a"
                        >{line}</text>
                    {/each}
                </g>
            {/if}
        {/each}

        <!-- 6b) §28.3 / AC-527: lifeline end cap of the selected participant (top-most, above notes) -->
        {#if lifelineCap}
            {@const z = zoomFactor()}
            <g
                class="uml-seq-lifeline-end"
                class:is-active={drag !== null && drag.active && drag.mode === "lifelen"}
                data-seq-lifeline-end={lifelineCap.id}
                style="cursor:ns-resize"
            >
                <circle class="uml-seq-lifeline-end-hit" cx={f1(lifelineCap.cx)} cy={f1(lifelineCap.cy)} r={f1(10 / z)} fill="transparent" pointer-events="all" />
                <circle
                    class="uml-seq-lifeline-end-dot"
                    cx={f1(lifelineCap.cx)}
                    cy={f1(lifelineCap.cy)}
                    r={f1(4.5 / z)}
                    fill="#ffffff"
                    stroke="#2563eb"
                    stroke-width={f1(1.6 / z)}
                    pointer-events="none"
                />
            </g>
        {/if}

        <!-- 7) Drag ghosts / insertion indicators -->
        {#if ghostLink}
            <g data-testid="seq-link-ghost" pointer-events="none">
                <line
                    class="uml-seq-ghost"
                    x1={f1(ghostLink.x1)}
                    y1={f1(ghostLink.y)}
                    x2={f1(ghostLink.x2)}
                    y2={f1(ghostLink.y)}
                    stroke="#2563eb"
                    stroke-width="2"
                    stroke-dasharray="6 4"
                />
                <circle cx={f1(ghostLink.x2)} cy={f1(ghostLink.y)} r="4" fill="#2563eb" />
            </g>
        {/if}
        {#if ghostPart}
            <line
                class="uml-seq-ghost"
                data-testid="seq-insert-line"
                x1={f1(ghostPart.cx)}
                y1={f1(ghostPart.y1)}
                x2={f1(ghostPart.cx)}
                y2={f1(ghostPart.y2)}
                stroke="#2563eb"
                stroke-width="2"
                pointer-events="none"
            />
        {/if}
        {#if ghostMsg}
            <!-- 0.15.0 §28.13 D / AC-555: target row band + bold insertion line (3px, 6 3, round) + two end dots -->
            <rect
                class="uml-seq-ghost"
                data-testid="seq-insert-row"
                x="0"
                y={f1(ghostMsg.y)}
                width={f1(ghostMsg.width)}
                height="28"
                rx="4"
                fill="#2563eb"
                fill-opacity="0.08"
                pointer-events="none"
            />
            <line
                class="uml-seq-ghost"
                data-testid="seq-insert-line"
                x1="0"
                y1={f1(ghostMsg.y)}
                x2={f1(ghostMsg.width)}
                y2={f1(ghostMsg.y)}
                stroke="#2563eb"
                stroke-width="3"
                stroke-dasharray="6 3"
                stroke-linecap="round"
                pointer-events="none"
            />
            <circle class="uml-seq-ghost" cx="4" cy={f1(ghostMsg.y)} r="4" fill="#2563eb" pointer-events="none" />
            <circle class="uml-seq-ghost" cx={f1(ghostMsg.width - 4)} cy={f1(ghostMsg.y)} r="4" fill="#2563eb" pointer-events="none" />
        {/if}

        <!-- 8) 0.15.0 §28.6 / AC-544: marquee selection rect in SVG view coordinates (pointer-events none) -->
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

    <!-- Chained linking hint bar -->
    {#if chainFrom !== null && !draft}
        <div class="uml-seq-chain-hint" role="status" data-testid="seq-chain-hint">{t("seqChainHint")}</div>
    {/if}

    <!-- Draft inline editor (never persisted) -->
    {#if draft}
        <div
            class="uml-seq-draft-editor"
            data-testid="seq-draft-editor"
            bind:this={editorEl}
            style={`left:${editorPos.left}px;top:${editorPos.top}px;max-width:${editorPos.maxWidth}px`}
            role="group"
            aria-label={tf("seqDraftTitle", { from: draftFromName, to: draftToName })}
            onpointerdown={(event) => event.stopPropagation()}
        >
            <select
                class="uml-seq-draft-kind"
                data-testid="seq-draft-kind"
                aria-label={t("seqMsgKindLabel")}
                value={draft.kind}
                onchange={onEditorKindChange}
            >
                {#each SEQ_MESSAGE_KINDS as kind (kind)}
                    <option value={kind} disabled={kind === "reply" && draftIsSelf}>
                        {t(kind === "sync" ? "seqMsgKindShortSync" : kind === "async" ? "seqMsgKindShortAsync" : "seqMsgKindShortReply")}
                    </option>
                {/each}
            </select>
            <input
                bind:this={editorInputEl}
                class="uml-seq-draft-input"
                data-testid="seq-draft-input"
                type="text"
                maxlength={SEQ_MESSAGE_LABEL_MAX}
                autocomplete="off"
                placeholder={tf("seqDraftPlaceholder", { from: draftFromName, to: draftToName })}
                value={draft.label}
                oninput={onEditorInput}
                onkeydown={onEditorKeyDown}
                onblur={onEditorBlur}
            />
            <button class="uml-btn sm primary" type="button" data-testid="seq-draft-ok" onmousedown={(event) => event.preventDefault()} onclick={() => commitDraft("ok")}>{t("seqDraftOk")}</button>
            <button class="uml-btn sm" type="button" data-testid="seq-draft-cancel" onmousedown={(event) => event.preventDefault()} onclick={cancelDraft}>{t("confirmCancel")}</button>
            <div class="uml-seq-draft-err" data-testid="seq-draft-err" role="alert" hidden={!editorError}>{t("seqMsgLabelRequired")}</div>
        </div>
    {/if}
</div>
