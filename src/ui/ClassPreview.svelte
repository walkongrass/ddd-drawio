<script lang="ts">
    import { onDestroy } from "svelte";
    import { currentExportLang, isEnglish, t, tf } from "@/i18n";
    import {
        CLASS_GEOM,
        UML_COLORS,
        computeClassLayout,
        fitText,
        isDashedRelation,
        type EdgeGeometry,
        type NodeMetrics
    } from "@/model/drawio/classLayout";
    import { estTextWidth } from "@/model/drawio/textMetrics";
    import { findClassifier, findPackage, type Selection } from "@/model/uml/operations";
    import { memberFontStyle, type ParsedMember } from "@/model/uml/parseMember";
    import type { Classifier, Model, RelationKind } from "@/model/uml/types";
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
        onMoveClassifier,
        onToast,
        zoom = 1
    }: {
        model: Model;
        selection: Selection | null;
        interactive: boolean;
        onSelect: (selection: Selection | null) => void;
        onLink: (fromId: string, toId: string) => void;
        onMoveClassifier: (id: string, packageId: string | null) => void;
        onToast: (message: string) => void;
        /** Pure view zoom factor (1 = 100%); never persisted or exported. */
        zoom?: number;
    } = $props();

    const english = isEnglish();
    const layout = $derived(computeClassLayout(model, currentExportLang()));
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
        startBox: { x: number; y: number; w: number; h: number } | null;
        gx: number;
        gy: number;
        targetPkgId: string | null;
    }
    type DragState = LinkDragState | NodeMoveDragState;
    let drag = $state<DragState | null>(null);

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

    function moveChip(targetPkgId: string | null, currentPkgId: string | null): { text: string; kind: "in" | "out" | "same" } {
        if (targetPkgId === currentPkgId) {
            if (currentPkgId !== null) {
                return { text: tf("moveChipSamePkg", { pkg: pkgDisplayName(currentPkgId) }), kind: "same" };
            }
            return { text: t("moveChipSameNone"), kind: "same" };
        }
        if (targetPkgId !== null) {
            return { text: tf("moveChipInto", { pkg: pkgDisplayName(targetPkgId) }), kind: "in" };
        }
        return { text: t("moveChipOut"), kind: "out" };
    }

    function ghostChip(state: NodeMoveDragState): { text: string; kind: "in" | "out" | "same"; x: number; y: number; w: number; h: number; bg: string } {
        const current = classifierOf(state.sourceId)?.packageId ?? null;
        const base = moveChip(state.targetPkgId, current);
        const w = Math.round(estTextWidth(base.text, 11.5)) + 18;
        const h = 22;
        const boxW = state.startBox?.w ?? 0;
        let cx = state.gx + boxW + 10;
        let cy = state.gy + 4;
        if (cx + w > layout.width - 4) {
            cx = Math.max(4, state.gx - w - 10);
        }
        cy = Math.max(4, Math.min(cy, layout.height - h - 4));
        const bg = base.kind === "same" ? "#475569" : base.kind === "out" ? "#b45309" : "#2563eb";
        return { ...base, x: cx, y: cy, w, h, bg };
    }

    function isDropTarget(pid: string): boolean {
        if (!drag || drag.kind !== "node-move" || !drag.active) {
            return false;
        }
        const current = classifierOf(drag.sourceId)?.packageId ?? null;
        return drag.targetPkgId === pid && pid !== current;
    }

    function onPointerDown(event: PointerEvent): void {
        if (event.button !== 0 || !interactive) {
            return;
        }
        const target = event.target as Element | null;
        const closest = (selector: string): Element | null =>
            target && typeof target.closest === "function" ? target.closest(selector) : null;
        const nodeEl = closest("[data-node]");
        if (nodeEl) {
            const sourceId = nodeEl.getAttribute("data-node") ?? "";
            if (closest(".uml-lnk-dot")) {
                // Right-edge ＋ handle → relation link drag.
                drag = { kind: "link", sourceId, x0: event.clientX, y0: event.clientY, active: false, gx: 0, gy: 0, hoverId: null, hoverOk: false };
            } else {
                // Node body → change package membership drag.
                const box = layout.boxes[sourceId];
                drag = {
                    kind: "node-move",
                    sourceId,
                    x0: event.clientX,
                    y0: event.clientY,
                    active: false,
                    startBox: box ? { x: box.x, y: box.y, w: box.w, h: box.h } : null,
                    gx: 0,
                    gy: 0,
                    targetPkgId: null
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
            onSelect({ type: "package", id: pkgEl.getAttribute("data-pkg") ?? "" });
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
        // node-move: the dashed outline follows the pointer delta (÷ zoom); the drop target is a geometric hit.
        if (!drag.active) {
            if (dist < 5) {
                return;
            }
            drag.active = true;
        }
        if (!drag.startBox) {
            return;
        }
        const scale = zoom > 0 ? zoom : 1;
        drag.gx = Math.max(0, Math.round(drag.startBox.x + (event.clientX - drag.x0) / scale));
        drag.gy = Math.max(0, Math.round(drag.startBox.y + (event.clientY - drag.y0) / scale));
        const view = clientToView(event.clientX, event.clientY);
        drag.targetPkgId = pkgAtPoint(view);
    }

    function onDragUp(event: PointerEvent): void {
        if (!drag) {
            return;
        }
        endDragListeners();
        const state = drag;
        drag = null;
        if (!state.active) {
            onSelect({ type: "classifier", id: state.sourceId });
            return;
        }
        if (state.kind === "node-move") {
            if (!state.startBox) {
                return;
            }
            const view = clientToView(event.clientX, event.clientY);
            onMoveClassifier(state.sourceId, pkgAtPoint(view));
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
        drag = null;
    }

    function onWindowKeyDown(event: KeyboardEvent): void {
        if (event.key === "Escape" && drag) {
            onDragCancel();
        }
    }

    onDestroy(() => {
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
                {:else if relation.kind === "DEPENDENCY"}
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

    {#if drag && drag.kind === "node-move" && drag.active && drag.startBox}
        {@const chip = ghostChip(drag)}
        <g class="uml-node-ghost" data-testid="node-ghost" data-kind={chip.kind} pointer-events="none">
            <rect
                data-role="ghost-outline"
                x={drag.gx}
                y={drag.gy}
                width={drag.startBox.w}
                height={drag.startBox.h}
                rx="3"
                fill="rgba(37, 99, 235, 0.08)"
                stroke={UML_COLORS.accent}
                stroke-width="1.6"
                stroke-dasharray="6 4"
            />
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
