<script lang="ts">
    import { onMount, tick } from "svelte";
    import { isEnglish, t, tf } from "@/i18n";
    import {
        UC_COLORS,
        UC_GEOM,
        computeUseCaseLayout,
        fitUseCaseName,
        type UseCaseEdgeGeometry,
        type UseCaseLabelBox
    } from "@/model/drawio/useCaseLayout";
    import {
        useCaseDisplayName,
        useCaseKindsFor,
        useCaseLinkCandidate,
        useCaseNodeKind,
        type UseCaseNodeKind
    } from "@/model/uml/useCase";
    import type { ActorNode, SystemBoundary, UseCaseDiagram, UseCaseNode, UseCaseRelation } from "@/model/uml/types";
    import { actorTreeName, boundaryTreeName, useCaseTreeName } from "@/ui/display";
    import { localizeReason } from "@/ui/reasonI18n";
    import { clientToViewPoint } from "@/ui/zoom";

    export type UcSelection = { type: "actor" | "usecase" | "boundary" | "relation"; id: string };
    export type UcRenameType = "actor" | "usecase" | "boundary";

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
        onDraggingChange
    }: {
        useCase: UseCaseDiagram;
        selection: UcSelection | null;
        zoom: number;
        interactive: boolean;
        onSelect: (next: UcSelection | null) => void;
        onMoveCommit: (commit: UcMoveCommit) => void;
        onLinkCreated: (link: UcLinkCreated) => void;
        onOpenCreateMenu: (menu: { clientX: number; clientY: number; vx: number; vy: number; boundaryId: string | null }) => void;
        onOpenKindPicker: (pick: { relationId: string; clientX: number; clientY: number }) => void;
        onToast: (message: string, ms?: number) => void;
        onRenameCommit: (type: UcRenameType, id: string, name: string) => void;
        onDraggingChange?: (dragging: boolean) => void;
    } = $props();

    const english = isEnglish();
    const RENAME_MAX = 40;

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
    }

    type DragState = MoveDrag | LinkDrag;

    let svgEl = $state<SVGSVGElement | undefined>();
    let drag = $state<DragState | null>(null);
    /** Transient world-coordinate override shown while dragging (never written to the model here). */
    let dragPos = $state<{ type: "actor" | "usecase"; id: string; x: number; y: number } | null>(null);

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

    const layout = $derived(computeUseCaseLayout(useCase, { live: dragPos }));
    const shift = $derived(layout.shift);

    function f1(value: number): number {
        const rounded = Math.round(value * 10) / 10;
        return Object.is(rounded, -0) ? 0 : rounded;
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

    function isSelected(type: UcSelection["type"], id: string): boolean {
        return selection !== null && selection.type === type && selection.id === id;
    }

    // ---- SVG geometry helpers (ported from Demo v14) ----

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
        return clientToViewPoint(rect, zoom, layout.width, clientX, clientY);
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

    /** Esc / view switch / unmount: abandon the in-flight drag without writing anything. */
    export function cancelDrag(): void {
        if (!drag) {
            return;
        }
        removeDragListeners();
        drag = null;
        dragPos = null;
        setDragging(false);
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
            chip: null
        };
        addDragListeners();
        event.preventDefault();
    }

    function startLinkDrag(event: PointerEvent, srcKind: UseCaseNodeKind, sourceId: string): void {
        drag = { kind: "uc-link", srcKind, sourceId, x0: event.clientX, y0: event.clientY, active: false, cur: null, target: null, valid: null };
        addDragListeners();
        event.preventDefault();
    }

    function onWindowPointerMove(event: PointerEvent): void {
        const d = drag;
        if (!d) {
            return;
        }
        if (d.kind === "uc-link") {
            if (!d.active) {
                if (Math.hypot(event.clientX - d.x0, event.clientY - d.y0) < 5) {
                    return;
                }
                d.active = true;
                setDragging(true);
            }
            d.cur = clientToView(event.clientX, event.clientY);
            const target = nodeTargetAtClient(event.clientX, event.clientY);
            if (!target) {
                d.target = null;
                d.valid = null;
                return;
            }
            const candidate = useCaseLinkCandidate(useCase, d.srcKind, d.sourceId, target.kind, target.id);
            d.target = candidate.ok ? target : null;
            d.valid = candidate.ok;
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
            x: Math.max(0, Math.min(50000, Math.round(d.startRaw.x + dx))),
            y: Math.max(0, Math.min(50000, Math.round(d.startRaw.y + dy)))
        };
        d.pending = raw;
        dragPos = { type: d.type, id: d.id, x: raw.x, y: raw.y };
        if (d.type === "usecase") {
            const v = clientToView(event.clientX, event.clientY);
            const hit = boundaryAtPointInBoxes(d.frozenBoundaryBoxes, v);
            const cur = d.startBoundaryId || null;
            d.dropTarget = hit;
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
        if (d.kind === "uc-link") {
            removeDragListeners();
            drag = null;
            setDragging(false);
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
                onSelect({ type: "actor", id });
                startMoveDrag(event, "actor", id);
            }
            return;
        }
        const useCaseEl = target.closest("[data-uc-usecase]");
        if (useCaseEl) {
            const id = useCaseEl.getAttribute("data-uc-usecase") ?? "";
            if (useCase.useCases.some((item) => item.id === id)) {
                onSelect({ type: "usecase", id });
                startMoveDrag(event, "usecase", id);
            }
            return;
        }
        const boundaryEl = target.closest("[data-uc-boundary]");
        if (boundaryEl) {
            const id = boundaryEl.getAttribute("data-uc-boundary") ?? "";
            if (useCase.boundaries.some((item) => item.id === id)) {
                onSelect({ type: "boundary", id });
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
        onSelect(null);
    }

    function onCapturePointerDown(event: PointerEvent): void {
        if (event.button !== 0 || !interactive) {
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
        if (target.closest("[data-uc-actor]") || target.closest("[data-uc-usecase]") || target.closest("[data-uc-lnk-hit]")) {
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
            left: f1(world.x * z),
            top: f1(world.y * z),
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
            x1: box.x + box.w,
            y1: d.srcKind === "actor" ? box.y + 21 : box.y + box.h / 2,
            x2: d.cur.x,
            y2: d.cur.y,
            stroke: d.valid === false ? UC_COLORS.bad : UC_COLORS.accent
        };
    }

    const edgeGeoOf = (relationId: string): UseCaseEdgeGeometry | undefined => layout.edgeGeo[relationId];
    const labelOf = (relationId: string): UseCaseLabelBox | null => layout.edgeGeo[relationId]?.label ?? null;

    // Remove any listeners if the component is torn down mid-drag (view switch / project switch).
    onMount(() => {
        return () => {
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
    viewBox={`0 0 ${layout.width} ${layout.height}`}
    width={Math.round(layout.width * zoom)}
    height={Math.round(layout.height * zoom)}
    style={`width:${Math.round(layout.width * zoom)}px;height:${Math.round(layout.height * zoom)}px`}
    onpointerdowncapture={onCapturePointerDown}
    onpointerdown={onSvgPointerDown}
    ondragstart={(event) => event.preventDefault()}
>
    <!-- 1) System boundaries (bottom layer) -->
    {#each useCase.boundaries as boundary (boundary.id)}
        {@const box = layout.boundaryBoxes[boundary.id]}
        {#if box}
            {@const on = isSelected("boundary", boundary.id)}
            <g class="uml-uc-boundary" class:is-selected={on} data-uc-boundary={boundary.id}>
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
            <g class="uml-uc-actor" class:is-selected={on} data-uc-actor={actor.id}>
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
            <g class="uml-uc-usecase" class:is-selected={on} data-uc-usecase={node.id}>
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

    <!-- 5) ＋ link handles (constant on-screen size ÷ zoom) -->
    <g class="uml-uc-lnk-layer">
        {#each useCase.actors as actor (actor.id)}
            {@const box = layout.actorBoxes[actor.id]}
            {#if box}
                {@const hx = box.x + box.w}
                {@const hy = box.y + 21}
                {@const r = 8 / (zoom > 0 ? zoom : 1)}
                {@const hr = 12 / (zoom > 0 ? zoom : 1)}
                <g class="uml-uc-lnk-dot" data-uc-lnk-hit={`actor:${actor.id}`}>
                    <circle cx={f1(hx)} cy={f1(hy)} r={f1(r)} fill="#ffffff" stroke={UC_COLORS.accent} stroke-width={f1(1.4 / (zoom > 0 ? zoom : 1))} pointer-events="none" />
                    <line x1={f1(hx - r * 0.5)} y1={f1(hy)} x2={f1(hx + r * 0.5)} y2={f1(hy)} stroke={UC_COLORS.accent} stroke-width={f1(1.6 / (zoom > 0 ? zoom : 1))} pointer-events="none" />
                    <line x1={f1(hx)} y1={f1(hy - r * 0.5)} x2={f1(hx)} y2={f1(hy + r * 0.5)} stroke={UC_COLORS.accent} stroke-width={f1(1.6 / (zoom > 0 ? zoom : 1))} pointer-events="none" />
                    <circle class="uml-uc-lnk-hit" cx={f1(hx)} cy={f1(hy)} r={f1(hr)} fill="transparent" pointer-events="all" style="cursor:crosshair" />
                </g>
            {/if}
        {/each}
        {#each useCase.useCases as node (node.id)}
            {@const box = layout.ucBoxes[node.id]}
            {#if box}
                {@const hx = box.x + box.w}
                {@const hy = box.y + box.h / 2}
                {@const r = 8 / (zoom > 0 ? zoom : 1)}
                {@const hr = 12 / (zoom > 0 ? zoom : 1)}
                <g class="uml-uc-lnk-dot" data-uc-lnk-hit={`usecase:${node.id}`}>
                    <circle cx={f1(hx)} cy={f1(hy)} r={f1(r)} fill="#ffffff" stroke={UC_COLORS.accent} stroke-width={f1(1.4 / (zoom > 0 ? zoom : 1))} pointer-events="none" />
                    <line x1={f1(hx - r * 0.5)} y1={f1(hy)} x2={f1(hx + r * 0.5)} y2={f1(hy)} stroke={UC_COLORS.accent} stroke-width={f1(1.6 / (zoom > 0 ? zoom : 1))} pointer-events="none" />
                    <line x1={f1(hx)} y1={f1(hy - r * 0.5)} x2={f1(hx)} y2={f1(hy + r * 0.5)} stroke={UC_COLORS.accent} stroke-width={f1(1.6 / (zoom > 0 ? zoom : 1))} pointer-events="none" />
                    <circle class="uml-uc-lnk-hit" cx={f1(hx)} cy={f1(hy)} r={f1(hr)} fill="transparent" pointer-events="all" style="cursor:crosshair" />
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

    <!-- 7) Link-drag ghost line -->
    {#if ghostGeometry()}
        {@const ghost = ghostGeometry()!}
        <line
            class="uml-uc-ghost-line"
            data-testid="uc-link-ghost"
            x1={f1(ghost.x1)}
            y1={f1(ghost.y1)}
            x2={f1(ghost.x2)}
            y2={f1(ghost.y2)}
            stroke={ghost.stroke}
            stroke-width="2"
            stroke-dasharray="5 4"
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
