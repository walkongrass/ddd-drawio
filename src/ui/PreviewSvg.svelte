<script lang="ts">
    import { onMount } from "svelte";
    import type { Model } from "@/model/ddd/types";
    import type { DrawioLabels } from "@/model/drawio/labels";
    import {
        PREVIEW_LINK_BLUE,
        PREVIEW_LINK_RED,
        renderContextMapPreview,
        renderDomainPreview,
        type PreviewStrings
    } from "@/model/drawio/preview";
    import {
        dragThresholdExceeded,
        parseNodeKey,
        type LinkCheck,
        type LinkDropPoint,
        type LinkNode
    } from "@/ui/linkDrag";

    let {
        model,
        view,
        domainCtxId,
        labels,
        selectedKey,
        checkLink,
        onSelectNode,
        onLinkDrop,
        onBlankPointerDown,
        strings
    }: {
        model: Model;
        view: "map" | "domain";
        domainCtxId: string;
        labels: DrawioLabels;
        selectedKey: string | null;
        checkLink: (source: LinkNode, target: LinkNode) => LinkCheck;
        onSelectNode: (key: string) => void;
        onLinkDrop: (source: LinkNode, target: LinkNode | null, drop: LinkDropPoint) => void;
        onBlankPointerDown?: () => void;
        strings?: Partial<PreviewStrings>;
    } = $props();

    let stageEl: HTMLDivElement | undefined = $state();

    // Drag state that drives the ghost line / target highlight.
    let dragActive = $state(false);
    let sourceCenter = $state<{ x: number; y: number } | null>(null);
    let cursor = $state<{ x: number; y: number } | null>(null);
    let targetKey = $state<string | null>(null);
    let targetCenter = $state<{ x: number; y: number } | null>(null);
    let targetOk = $state(false);

    // Press bookkeeping that never needs to trigger a render.
    let armed: { source: LinkNode; key: string; x0: number; y0: number } | null = null;

    const highlightKey = $derived(dragActive ? targetKey : null);

    const result = $derived.by(() => {
        const options = { labels, includeLegend: true, selectedKey, highlightKey, highlightOk: targetOk, strings };
        if (view === "map") {
            return renderContextMapPreview(model, options);
        }
        return renderDomainPreview(model, domainCtxId, options);
    });

    const ghostEnd = $derived(targetKey && targetOk && targetCenter ? targetCenter : cursor);
    const ghostColor = $derived(targetKey ? (targetOk ? PREVIEW_LINK_BLUE : PREVIEW_LINK_RED) : PREVIEW_LINK_BLUE);

    function nodeElement(key: string): Element | null {
        if (!stageEl) {
            return null;
        }
        const nodes = stageEl.querySelectorAll("[data-node]");
        for (const node of nodes) {
            if (node.getAttribute("data-node") === key) {
                return node;
            }
        }
        return null;
    }

    function nodeAtPoint(clientX: number, clientY: number): { key: string; node: LinkNode; el: Element } | null {
        if (!stageEl || typeof document.elementFromPoint !== "function") {
            return null;
        }
        const under = document.elementFromPoint(clientX, clientY);
        const el = under && typeof under.closest === "function" ? under.closest("[data-node]") : null;
        if (!el || !stageEl.contains(el)) {
            return null;
        }
        const key = el.getAttribute("data-node");
        const node = parseNodeKey(key);
        return key && node ? { key, node, el } : null;
    }

    function resetDrag(): void {
        dragActive = false;
        sourceCenter = null;
        cursor = null;
        targetKey = null;
        targetCenter = null;
        targetOk = false;
    }

    function removeWindowListeners(): void {
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerUp);
        window.removeEventListener("pointercancel", onPointerCancel);
        window.removeEventListener("blur", onWindowBlur);
    }

    function cancelDrag(): void {
        removeWindowListeners();
        armed = null;
        resetDrag();
    }

    function onWindowBlur(): void {
        cancelDrag();
    }

    function onPointerCancel(): void {
        cancelDrag();
    }

    function onKeydown(event: KeyboardEvent): void {
        if (event.key === "Escape" && armed) {
            event.preventDefault();
            cancelDrag();
        }
    }

    function onPointerDown(event: PointerEvent): void {
        if (event.button !== 0) {
            return;
        }
        const target = event.target as Element | null;
        const el = target && typeof target.closest === "function" ? target.closest("[data-node]") : null;
        if (!el || !stageEl || !stageEl.contains(el)) {
            onBlankPointerDown?.();
            return;
        }
        const key = el.getAttribute("data-node");
        const source = parseNodeKey(key);
        if (!key || !source) {
            return;
        }
        cancelDrag();
        armed = { source, key, x0: event.clientX, y0: event.clientY };
        window.addEventListener("pointermove", onPointerMove);
        window.addEventListener("pointerup", onPointerUp);
        window.addEventListener("pointercancel", onPointerCancel);
        window.addEventListener("blur", onWindowBlur);
        event.preventDefault();
    }

    function onPointerMove(event: PointerEvent): void {
        if (!armed || !stageEl) {
            return;
        }
        if (!dragActive) {
            if (!dragThresholdExceeded(armed.x0, armed.y0, event.clientX, event.clientY)) {
                return;
            }
            const stageRect = stageEl.getBoundingClientRect();
            const el = nodeElement(armed.key);
            const rect = el ? el.getBoundingClientRect() : stageRect;
            sourceCenter = {
                x: rect.left + rect.width / 2 - stageRect.left,
                y: rect.top + rect.height / 2 - stageRect.top
            };
            dragActive = true;
        }
        const stageRect = stageEl.getBoundingClientRect();
        cursor = { x: event.clientX - stageRect.left, y: event.clientY - stageRect.top };
        const hit = nodeAtPoint(event.clientX, event.clientY);
        if (!hit || hit.key === armed.key) {
            if (targetKey !== null) {
                targetKey = null;
                targetCenter = null;
                targetOk = false;
            }
            return;
        }
        const check = checkLink(armed.source, hit.node);
        if (hit.key !== targetKey) {
            const rect = hit.el.getBoundingClientRect();
            targetCenter = {
                x: rect.left + rect.width / 2 - stageRect.left,
                y: rect.top + rect.height / 2 - stageRect.top
            };
            targetKey = hit.key;
            targetOk = check.ok;
        } else if (check.ok !== targetOk) {
            targetOk = check.ok;
        }
    }

    function onPointerUp(event: PointerEvent): void {
        if (!armed) {
            return;
        }
        const current = armed;
        removeWindowListeners();
        armed = null;
        if (!dragActive) {
            // A press that never crossed the threshold is a click: select the node.
            onSelectNode(current.key);
            return;
        }
        const hit = nodeAtPoint(event.clientX, event.clientY);
        const onSelf = !!hit && hit.key === current.key;
        const target = hit && !onSelf ? hit.node : null;
        resetDrag();
        if (onSelf) {
            // Released on the source node: nothing to create, no toast.
            return;
        }
        onLinkDrop(current.source, target, { clientX: event.clientX, clientY: event.clientY });
    }

    onMount(() => {
        window.addEventListener("keydown", onKeydown);
        return () => {
            window.removeEventListener("keydown", onKeydown);
            removeWindowListeners();
        };
    });
</script>

<!-- The stage is a pointer-driven drawing surface; every selectable node has a keyboard equivalent in the model tree. -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="ddd-stage" bind:this={stageEl} onpointerdown={onPointerDown} data-testid="preview-stage" data-view={view}>
    {#if result}
        <div class="ddd-preview-svg" data-testid="preview-svg">{@html result.svg}</div>
    {/if}
    {#if dragActive && sourceCenter && cursor && ghostEnd}
        <svg
            class="ddd-ghost"
            aria-hidden="true"
            data-testid="link-ghost"
            data-target={targetKey ?? ""}
            data-ok={targetOk ? "true" : "false"}
        >
            <line
                x1={sourceCenter.x}
                y1={sourceCenter.y}
                x2={ghostEnd.x}
                y2={ghostEnd.y}
                stroke={ghostColor}
                stroke-width="1.8"
                stroke-dasharray="5 4"
                stroke-linecap="round"
            />
            <circle cx={ghostEnd.x} cy={ghostEnd.y} r="4" fill={ghostColor} />
        </svg>
    {/if}
</div>
