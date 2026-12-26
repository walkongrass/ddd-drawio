<script lang="ts">
    /**
     * Read-only sequence diagram preview (spec v1.17 §25.2 A5 / AC-421, 0.12.0 D2).
     *
     * Same geometry source as the .drawio export (`computeSequenceLayout`). Click-only selection:
     * participants / messages (incl. label plates) / notes; blank clears. No dragging, no ＋ handles,
     * no double-click create, no Shift multi-select, no context menu.
     */
    import { t } from "@/i18n";
    import { fitText, NOTE_GEOM } from "@/model/drawio/classLayout";
    import { computeSequenceLayout, SEQ_GEOM } from "@/model/drawio/sequenceLayout";
    import { seqMessageLabelText, seqParticipantDisplayName } from "@/model/uml/sequence";
    import type { Model, SequenceDiagram } from "@/model/uml/types";
    import type { SeqSelection } from "./display";

    let {
        diagram,
        model,
        selection,
        zoom,
        interactive,
        onSelect
    }: {
        diagram: SequenceDiagram;
        model: Model;
        selection: SeqSelection | null;
        zoom: number;
        interactive: boolean;
        onSelect: (next: SeqSelection | null) => void;
    } = $props();

    const layout = $derived(computeSequenceLayout(diagram, model));

    function f1(value: number): number {
        const rounded = Math.round(value * 10) / 10;
        return Object.is(rounded, -0) ? 0 : rounded;
    }

    function isSelected(type: SeqSelection["type"], id: string): boolean {
        return selection !== null && selection.type === type && selection.id === id;
    }

    function onSvgPointerDown(event: PointerEvent): void {
        if (event.button !== 0 || !interactive) {
            return;
        }
        const target = event.target as Element | null;
        if (!target || typeof target.closest !== "function") {
            return;
        }
        const pEl = target.closest("[data-seq-participant]");
        if (pEl) {
            onSelect({ type: "seqParticipant", id: pEl.getAttribute("data-seq-participant") ?? "" });
            event.preventDefault();
            return;
        }
        const mEl = target.closest("[data-seq-message],[data-seq-label]");
        if (mEl) {
            onSelect({ type: "seqMessage", id: mEl.getAttribute("data-seq-message") ?? mEl.getAttribute("data-seq-label") ?? "" });
            event.preventDefault();
            return;
        }
        const nEl = target.closest("[data-seq-note]");
        if (nEl) {
            onSelect({ type: "seqNote", id: nEl.getAttribute("data-seq-note") ?? "" });
            event.preventDefault();
            return;
        }
        onSelect(null);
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
</script>

<svg
    class="uml-diagram uml-seq-diagram"
    xmlns="http://www.w3.org/2000/svg"
    role="img"
    aria-label={t("seqCanvasAria")}
    viewBox={`0 0 ${layout.width} ${layout.height}`}
    width={Math.round(layout.width * zoom)}
    height={Math.round(layout.height * zoom)}
    style={`width:${Math.round(layout.width * zoom)}px;height:${Math.round(layout.height * zoom)}px`}
    onpointerdown={onSvgPointerDown}
    ondragstart={(event) => event.preventDefault()}
    oncontextmenu={(event) => event.preventDefault()}
>
    <!-- 1) Lifelines -->
    {#each diagram.participants as participant (participant.id)}
        {@const box = layout.headerBoxes[participant.id]}
        {#if box}
            <line
                class="uml-seq-lifeline"
                data-seq-lifeline={participant.id}
                x1={f1(box.cx)}
                y1={f1(layout.headerBottom)}
                x2={f1(box.cx)}
                y2={f1(layout.lifelineBottom)}
                stroke="#6c8ebf"
                stroke-width="1.2"
                stroke-dasharray="6 4"
            />
        {/if}
    {/each}

    <!-- 2) Activation bars (derived from message order) -->
    {#each layout.activations as act (act.id)}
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
        />
    {/each}

    <!-- 3) Messages (line + arrow head) -->
    {#each diagram.messages as message (message.id)}
        {@const geo = layout.messageGeo[message.id]}
        {#if geo}
            {@const on = isSelected("seqMessage", message.id)}
            {@const color = on ? "#2563eb" : "#475569"}
            {@const arrow = arrowPoints(geo.pts, message.kind)}
            {@const pointsStr = geo.pts.map((p) => `${f1(p.x)},${f1(p.y)}`).join(" ")}
            <g class="uml-seq-message" class:is-selected={on} data-seq-message={message.id} data-seq-kind={message.kind}>
                <polyline
                    class="uml-seq-msg-hit"
                    points={pointsStr}
                    fill="none"
                    stroke="transparent"
                    stroke-width="12"
                    pointer-events="stroke"
                />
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
    {#each diagram.messages as message (message.id)}
        {@const geo = layout.messageGeo[message.id]}
        {#if geo}
            {@const lg = geo.label}
            {@const on = isSelected("seqMessage", message.id)}
            <g class="uml-seq-label" class:is-selected={on} data-seq-label={message.id} pointer-events="all">
                <rect x={f1(lg.x)} y={f1(lg.y)} width={f1(lg.w)} height={f1(lg.h)} rx="3" fill="#ffffff" fill-opacity="0.92" pointer-events="all" />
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
    {#each diagram.participants as participant (participant.id)}
        {@const box = layout.headerBoxes[participant.id]}
        {#if box}
            {@const on = isSelected("seqParticipant", participant.id)}
            <g class="uml-seq-participant" class:is-selected={on} data-seq-participant={participant.id}>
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
    {#each diagram.notes ?? [] as note (note.id)}
        {@const geo = layout.noteGeo[note.id]}
        {#if geo}
            {@const on = isSelected("seqNote", note.id)}
            <g class="uml-seq-note" class:is-selected={on} data-seq-note={note.id}>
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
</svg>
