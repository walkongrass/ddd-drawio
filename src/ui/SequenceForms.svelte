<script lang="ts">
    /**
     * Right-panel forms for the sequence diagram view (spec v1.17 §25.6–§25.7, 0.12.0 D2).
     *
     * Nothing selected → sequence model info (project name, add diagram / sample / clear);
     * diagram / participant / message / note forms mirror UseCaseForms. Every edit is committed
     * through ModelPanel's `commitEdit` wrapper (one store.update = one undo step).
     */
    import { t, tf } from "@/i18n";
    import { classifierDisplayName } from "@/model/uml/validate";
    import {
        SEQ_MESSAGE_LABEL_MAX,
        SEQ_NAME_MAX,
        SEQ_NOTE_MAX,
        findSeqDiagram,
        findSeqMessage,
        findSeqNote,
        findSeqParticipant,
        setSeqParticipantLifeline
    } from "@/model/uml/sequenceOperations";
    import { SEQ_MESSAGE_KINDS, seqParticipantDisplayName, seqRefResolves } from "@/model/uml/sequence";
    import { useCaseDisplayName } from "@/model/uml/useCase";
    import type { ModelStore } from "@/stores/modelStore";
    import type { CommitEdit } from "./avoid";
    import {
        seqDiagramTreeName,
        seqMsgKindGlyph,
        seqMsgKindShort,
        seqNoteTreeName,
        seqRefKindLabel,
        type SeqSelection
    } from "./display";

    let {
        store,
        selection,
        activeSeqId,
        commitEdit,
        onSelect,
        onSwitchDiagram,
        onToast,
        onModelName,
        onLoadSample,
        onClear,
        onDeleteDiagram,
        onDeleteParticipant,
        onDeleteMessage,
        onDeleteNote,
        onAddDiagram,
        onAddNote,
        onChainFrom,
        onAppendReply
    }: {
        store: ModelStore;
        selection: SeqSelection | null;
        activeSeqId: string | null;
        commitEdit: CommitEdit;
        onSelect: (next: SeqSelection) => void;
        onSwitchDiagram: (diagramId: string) => void;
        onToast: (message: string, ms?: number) => void;
        onModelName: (value: string) => void;
        onLoadSample: () => void;
        onClear: () => void;
        onDeleteDiagram: (diagramId: string) => void;
        onDeleteParticipant: (diagramId: string, participantId: string) => void;
        onDeleteMessage: (diagramId: string, messageId: string) => void;
        onDeleteNote: (diagramId: string, noteId: string) => void;
        onAddDiagram: () => void;
        onAddNote: (anchorMessageId: string | null) => void;
        /** 0.13.0 §26.3 (AC-491): 「＋ 下一条 →」 — continue chained linking from this message's receiver. */
        onChainFrom: (participantId: string) => void;
        /** 0.13.0 §26.3 (AC-491): 「＋ 返回」 — reply draft inserted right after this message. */
        onAppendReply: (messageId: string) => void;
    } = $props();

    let storeState = $derived($store);
    const model = $derived(storeState.file.model);
    const diagrams = $derived(model.sequence ?? []);

    /** Current diagram: explicit activeSeqId, else the first diagram, else null. */
    const diagram = $derived.by(() => {
        if (diagrams.length === 0) {
            return null;
        }
        return (activeSeqId ? diagrams.find((item) => item.id === activeSeqId) : undefined) ?? diagrams[0];
    });

    const participant = $derived(selection?.type === "seqParticipant" ? findSeqParticipant(diagram, selection.id) ?? null : null);
    const message = $derived(selection?.type === "seqMessage" ? findSeqMessage(diagram, selection.id) ?? null : null);
    const note = $derived(selection?.type === "seqNote" ? findSeqNote(diagram, selection.id) ?? null : null);

    const diagramNameInvalid = $derived(diagram !== null && (diagram.name ?? "").trim() === "");
    const participantNameInvalid = $derived(participant !== null && (participant.name ?? "").trim() === "");
    const messageLabelInvalid = $derived(message !== null && (message.label ?? "").trim() === "");
    const noteTextInvalid = $derived(note !== null && (note.text ?? "").trim() === "");
    /** Local red-bar state of the note textarea while the user has cleared it (empty is never written to the model). */
    let noteDraftError = $state(false);
    const noteErrorShown = $derived(noteTextInvalid || noteDraftError);
    const modelNameInvalid = $derived((model.name ?? "").trim() === "");

    /** Reference dropdown: class diagram classes / interfaces, use case diagram use cases (no actors, no packages). */
    const refClassOptions = $derived(model.classifiers);
    const refUseCaseOptions = $derived(model.useCase?.useCases ?? []);

    /** Whether the participant's reference resolves to a live target (name input read-only + follow hint). */
    const participantRefLive = $derived(participant !== null && seqRefResolves(model, participant.ref));

    const refTargetInfo = $derived.by(() => {
        const p = participant;
        if (!p?.ref) {
            return null;
        }
        if (p.ref.kind === "classifier") {
            const target = model.classifiers.find((item) => item.id === p.ref!.id);
            if (target) {
                return { kindLabel: seqRefKindLabel(p.ref, target.kind), name: classifierDisplayName(target) };
            }
            return null;
        }
        const target = model.useCase?.useCases.find((item) => item.id === p.ref!.id);
        if (target) {
            return { kindLabel: seqRefKindLabel(p.ref), name: useCaseDisplayName(target) };
        }
        return null;
    });

    const refSelectValue = $derived.by(() => {
        const p = participant;
        if (!p?.ref) {
            return "";
        }
        return `${p.ref.kind}:${p.ref.id}`;
    });

    const participantOptions = $derived(diagram?.participants ?? []);
    const messageFromValue = $derived(message?.fromId ?? "");
    const messageToValue = $derived(message?.toId ?? "");
    /** For a reply the receiver list excludes the sender; sync / async list everyone (self-call first when same). */
    const toOptions = $derived.by(() => {
        const m = message;
        if (!m) {
            return [];
        }
        if (m.kind === "reply") {
            return participantOptions.filter((p) => p.id !== m.fromId);
        }
        return participantOptions;
    });

    // ---- focus helpers (called by ModelPanel after creating an object via tick) ----
    let nameEl: HTMLInputElement | undefined = $state();
    let participantNameEl: HTMLInputElement | undefined = $state();
    let labelEl: HTMLInputElement | undefined = $state();
    let noteTextEl: HTMLTextAreaElement | undefined = $state();

    function focusAndSelect(el: HTMLInputElement | HTMLTextAreaElement | undefined): void {
        if (!el) {
            return;
        }
        el.focus();
        try {
            el.select();
        } catch {
            // select() is optional
        }
    }

    export function focusName(): void {
        focusAndSelect(nameEl);
    }
    export function focusParticipantName(): void {
        focusAndSelect(participantNameEl);
    }
    export function focusLabel(): void {
        focusAndSelect(labelEl);
    }
    export function focusNoteText(): void {
        focusAndSelect(noteTextEl);
    }

    // ---- input / change handlers ----

    function onDiagramNameInput(event: Event): void {
        const input = event.currentTarget as HTMLInputElement;
        let value = input.value;
        const chars = Array.from(value);
        if (chars.length > SEQ_NAME_MAX) {
            value = chars.slice(0, SEQ_NAME_MAX).join("");
            input.value = value;
        }
        const d = diagram;
        if (!d) {
            return;
        }
        const id = d.id;
        commitEdit(
            (m) => {
                const target = findSeqDiagram(m, id);
                if (target) {
                    target.name = value;
                }
            },
            null,
            { coalesce: `seq:name:${id}` }
        );
    }

    function onParticipantNameInput(event: Event): void {
        const input = event.currentTarget as HTMLInputElement;
        let value = input.value;
        const chars = Array.from(value);
        if (chars.length > SEQ_NAME_MAX) {
            value = chars.slice(0, SEQ_NAME_MAX).join("");
            input.value = value;
        }
        const p = participant;
        const d = diagram;
        if (!p || !d || p.ref) {
            return;
        }
        const diagramId = d.id;
        const participantId = p.id;
        commitEdit(
            (m) => {
                const target = findSeqParticipant(findSeqDiagram(m, diagramId), participantId);
                if (target) {
                    target.name = value;
                }
            },
            null,
            { coalesce: `seq:pname:${participantId}` }
        );
    }

    /**
     * 0.15.0 §28.3 / AC-532: right-panel lifeline extension input. Every input is clamped and
     * written at once (empty / 0 / negative → key deleted); no toast here (toasts belong to the
     * canvas drag, AC-529). Non-numeric text is ignored.
     */
    function onParticipantLifelineExtInput(event: Event): void {
        const input = event.currentTarget as HTMLInputElement;
        const p = participant;
        const d = diagram;
        if (!p || !d) {
            return;
        }
        const raw = input.value.trim();
        let ext = 0;
        if (raw !== "") {
            const num = Number(raw);
            if (!Number.isFinite(num)) {
                return;
            }
            ext = num;
        }
        const diagramId = d.id;
        const participantId = p.id;
        commitEdit(
            (m) => {
                setSeqParticipantLifeline(m, diagramId, participantId, ext);
            },
            null,
            { coalesce: `seq:lifelineExt:${participantId}` }
        );
    }

    function onParticipantRefChange(event: Event): void {
        const select = event.currentTarget as HTMLSelectElement;
        const p = participant;
        const d = diagram;
        if (!p || !d) {
            return;
        }
        const value = select.value;
        const diagramId = d.id;
        const participantId = p.id;
        commitEdit((m) => {
            const target = findSeqParticipant(findSeqDiagram(m, diagramId), participantId);
            if (!target) {
                return;
            }
            if (value === "") {
                if (target.ref) {
                    target.name = seqParticipantDisplayName(m, target);
                    delete target.ref;
                }
                return;
            }
            const sep = value.indexOf(":");
            const kind = value.slice(0, sep);
            const id = value.slice(sep + 1);
            if (kind === "classifier") {
                const node = m.classifiers.find((item) => item.id === id);
                if (node) {
                    target.ref = { kind: "classifier", id };
                    target.name = classifierDisplayName(node);
                }
            } else if (kind === "usecase") {
                const node = m.useCase?.useCases.find((item) => item.id === id);
                if (node) {
                    target.ref = { kind: "usecase", id };
                    target.name = useCaseDisplayName(node);
                }
            }
        });
    }

    function onMessageLabelInput(event: Event): void {
        const input = event.currentTarget as HTMLInputElement;
        let value = input.value;
        const chars = Array.from(value);
        if (chars.length > SEQ_MESSAGE_LABEL_MAX) {
            value = chars.slice(0, SEQ_MESSAGE_LABEL_MAX).join("");
            input.value = value;
        }
        const m = message;
        const d = diagram;
        if (!m || !d) {
            return;
        }
        const diagramId = d.id;
        const messageId = m.id;
        commitEdit(
            (mod) => {
                const target = findSeqMessage(findSeqDiagram(mod, diagramId), messageId);
                if (target) {
                    target.label = value;
                }
            },
            null,
            { coalesce: `seq:label:${messageId}` }
        );
    }

    function onMessageKindChange(event: Event): void {
        const select = event.currentTarget as HTMLSelectElement;
        const m = message;
        const d = diagram;
        if (!m || !d) {
            return;
        }
        const next = select.value;
        const diagramId = d.id;
        const messageId = m.id;
        if (next !== "sync" && next !== "async" && next !== "reply") {
            select.value = m.kind;
            return;
        }
        if (next === "reply" && m.fromId === m.toId) {
            onToast(t("seqMsgReplySelfToast"));
            select.value = m.kind;
            return;
        }
        commitEdit((mod) => {
            const target = findSeqMessage(findSeqDiagram(mod, diagramId), messageId);
            if (target) {
                target.kind = next;
            }
        });
    }

    function onMessageEndpointChange(event: Event, which: "from" | "to"): void {
        const select = event.currentTarget as HTMLSelectElement;
        const m = message;
        const d = diagram;
        if (!m || !d) {
            return;
        }
        const nextId = select.value;
        const prevFrom = m.fromId;
        const prevTo = m.toId;
        const nextFrom = which === "from" ? nextId : prevFrom;
        const nextTo = which === "to" ? nextId : prevTo;
        if (nextFrom === prevFrom && nextTo === prevTo) {
            return;
        }
        if (m.kind === "reply" && nextFrom === nextTo) {
            onToast(t("seqMsgReplySelfSame"));
            select.value = which === "from" ? prevFrom : prevTo;
            return;
        }
        if (!findSeqParticipant(d, nextFrom) || !findSeqParticipant(d, nextTo)) {
            select.value = which === "from" ? prevFrom : prevTo;
            return;
        }
        const diagramId = d.id;
        const messageId = m.id;
        commitEdit((mod) => {
            const target = findSeqMessage(findSeqDiagram(mod, diagramId), messageId);
            if (target) {
                target.fromId = nextFrom;
                target.toId = nextTo;
            }
        });
    }

    function onNoteTextInput(event: Event): void {
        const textarea = event.currentTarget as HTMLTextAreaElement;
        let value = textarea.value;
        const chars = Array.from(value);
        if (chars.length > SEQ_NOTE_MAX) {
            value = chars.slice(0, SEQ_NOTE_MAX).join("");
            textarea.value = value;
        }
        const n = note;
        const d = diagram;
        if (!n || !d) {
            return;
        }
        // Empty text is never written to the model (normalize would drop the note); the red bar
        // shows until text is typed again or the field blurs (which restores the last valid text).
        if (value.trim() === "") {
            noteDraftError = true;
            return;
        }
        noteDraftError = false;
        const diagramId = d.id;
        const noteId = n.id;
        commitEdit(
            (mod) => {
                const target = findSeqNote(findSeqDiagram(mod, diagramId), noteId);
                if (target) {
                    target.text = value.replace(/\r\n?/g, "\n").trim();
                }
            },
            null,
            { coalesce: `seq:note:${noteId}` }
        );
    }

    function onNoteBlur(event: FocusEvent): void {
        const n = note;
        const textarea = event.currentTarget as HTMLTextAreaElement;
        if (!n || !textarea) {
            return;
        }
        if (noteDraftError || (textarea.value ?? "").trim() === "") {
            noteDraftError = false;
            textarea.value = n.text;
        }
    }

    function onNoteAnchorChange(event: Event): void {
        const select = event.currentTarget as HTMLSelectElement;
        const n = note;
        const d = diagram;
        if (!n || !d) {
            return;
        }
        const value = select.value;
        const diagramId = d.id;
        const noteId = n.id;
        commitEdit((mod) => {
            const target = findSeqNote(findSeqDiagram(mod, diagramId), noteId);
            if (!target) {
                return;
            }
            target.messageId = value !== "" && findSeqMessage(findSeqDiagram(mod, diagramId), value) ? value : null;
        });
    }

    function kindLabel(kind: (typeof SEQ_MESSAGE_KINDS)[number]): string {
        return t(`seqMsgKind${kind === "sync" ? "Sync" : kind === "async" ? "Async" : "Reply"}`);
    }

    function kindDescription(kind: (typeof SEQ_MESSAGE_KINDS)[number]): string {
        return t(`seqMsgDesc${kind === "sync" ? "Sync" : kind === "async" ? "Async" : "Reply"}`);
    }
</script>

{#if !diagram}
    <div class="uml-fbody" data-testid="seq-model-info">
        <div class="uml-fsec-title">{t("fsecModelInfo")}</div>
        <label class="uml-fld">
            <span class="uml-flabel">{t("modelNameFieldLabel")}</span>
            <input
                class="uml-finput"
                data-bind="model.name"
                value={model.name}
                maxlength="60"
                placeholder={t("modelNamePlaceholder")}
                autocomplete="off"
                aria-invalid={modelNameInvalid ? "true" : "false"}
                oninput={(event) => onModelName(event.currentTarget.value)}
            />
            <div class="uml-ferr" role="alert" data-testid="model-name-error" hidden={!modelNameInvalid}>{t("modelNameRequired")}</div>
        </label>
        <div class="uml-ffoot">
            <button class="uml-btn sm" type="button" data-act="seq-add-diagram-form" onclick={onAddDiagram}>{t("seqAddDiagram")}</button>
            <button class="uml-btn sm" type="button" data-act="sample" onclick={onLoadSample}>{t("loadSampleModel")}</button>
            <button class="uml-btn sm danger" type="button" data-act="clear-model" onclick={onClear}>{t("clearModel")}</button>
        </div>
    </div>
{:else if participant}
    {@const item = participant}
    <div class="uml-fhead">
        <div class="uml-fkind"><span class="uml-pill seq-participant">{t("seqPillParticipant")}</span></div>
        <div class="uml-ftitle" data-testid="form-title">{seqParticipantDisplayName(model, item)}</div>
    </div>
    <div class="uml-fbody">
        {#if participantRefLive}
            <label class="uml-fld">
                <span class="uml-flabel">{t("seqParticipantNameFollow")}</span>
                <input
                    bind:this={participantNameEl}
                    class="uml-finput"
                    data-bind="seq.participantName"
                    value={seqParticipantDisplayName(model, item)}
                    readonly
                    aria-readonly="true"
                />
            </label>
            {#if refTargetInfo}
                <span class="uml-fhint" data-testid="seq-ref-follow-hint">
                    {tf("seqRefFollowHint", { kind: refTargetInfo.kindLabel, name: refTargetInfo.name })}
                </span>
            {/if}
        {:else}
            <label class="uml-fld">
                <span class="uml-flabel">{t("seqParticipantNameLabel")}</span>
                <input
                    bind:this={participantNameEl}
                    class="uml-finput"
                    data-bind="seq.participantName"
                    value={item.name}
                    maxlength={SEQ_NAME_MAX}
                    autocomplete="off"
                    aria-invalid={participantNameInvalid ? "true" : "false"}
                    oninput={onParticipantNameInput}
                />
                <div class="uml-ferr" role="alert" data-testid="seq-participant-name-error" hidden={!participantNameInvalid}>{t("seqParticipantNameRequired")}</div>
            </label>
        {/if}
        <label class="uml-fld">
            <span class="uml-flabel">{t("seqRefLabel")}</span>
            <select class="uml-fselect" data-testid="seq-ref-select" data-bind-change="seq.participantRef" value={refSelectValue} onchange={onParticipantRefChange}>
                <option value="">{t("seqRefNone")}</option>
                {#if refClassOptions.length > 0}
                    <optgroup label={t("seqRefGroupClass")}>
                        {#each refClassOptions as node (node.id)}
                            <option value={`classifier:${node.id}`}>{`${node.kind === "interface" ? t("kindInterface") : t("kindClass")} · ${classifierDisplayName(node)}`}</option>
                        {/each}
                    </optgroup>
                {/if}
                {#if refUseCaseOptions.length > 0}
                    <optgroup label={t("seqRefGroupUseCase")}>
                        {#each refUseCaseOptions as node (node.id)}
                            <option value={`usecase:${node.id}`}>{`${t("ucLegendUseCase")} · ${useCaseDisplayName(node)}`}</option>
                        {/each}
                    </optgroup>
                {/if}
            </select>
        </label>
        <label class="uml-fld">
            <span class="uml-flabel">{t("seqLifelineExtLabel")}</span>
            <input
                class="uml-finput"
                data-bind="seq.lifelineExt"
                data-testid="seq-lifeline-ext"
                type="text"
                inputmode="numeric"
                autocomplete="off"
                value={item.lifelineExt && item.lifelineExt > 0 ? item.lifelineExt : ""}
                placeholder={t("seqLifelineExtPlaceholder")}
                oninput={onParticipantLifelineExtInput}
            />
            <span class="uml-fhint" data-testid="seq-lifeline-ext-hint">{t("seqLifelineExtHint")}</span>
        </label>
        <div class="uml-fstat" data-testid="seq-participant-stats">
            {tf("seqParticipantStats", { n: diagram.messages.filter((m) => m.fromId === item.id || m.toId === item.id).length })}
        </div>
        <span class="uml-fhint">{t("seqRefNoteHint")}</span>
        <div class="uml-ffoot">
            <button
                class="uml-btn sm"
                type="button"
                data-act="seq-part-left"
                disabled={diagram.participants.findIndex((p) => p.id === item.id) <= 0}
                onclick={() => {
                    const diagramId = diagram.id;
                    const pid = item.id;
                    commitEdit((m) => {
                        const d = findSeqDiagram(m, diagramId);
                        if (!d) {
                            return;
                        }
                        const index = d.participants.findIndex((p) => p.id === pid);
                        if (index > 0) {
                            const [moved] = d.participants.splice(index, 1);
                            d.participants.splice(index - 1, 0, moved);
                        }
                    });
                }}
            >
                {t("seqMoveLeft")}
            </button>
            <button
                class="uml-btn sm"
                type="button"
                data-act="seq-part-right"
                disabled={diagram.participants.findIndex((p) => p.id === item.id) >= diagram.participants.length - 1}
                onclick={() => {
                    const diagramId = diagram.id;
                    const pid = item.id;
                    commitEdit((m) => {
                        const d = findSeqDiagram(m, diagramId);
                        if (!d) {
                            return;
                        }
                        const index = d.participants.findIndex((p) => p.id === pid);
                        if (index >= 0 && index < d.participants.length - 1) {
                            const [moved] = d.participants.splice(index, 1);
                            d.participants.splice(index + 1, 0, moved);
                        }
                    });
                }}
            >
                {t("seqMoveRight")}
            </button>
            <span class="uml-grow"></span>
            <button class="uml-btn sm danger" type="button" data-act="seq-del-participant" aria-keyshortcuts="Delete" onclick={() => onDeleteParticipant(diagram.id, item.id)}>
                {t("seqDeleteParticipantTitle")}
            </button>
        </div>
    </div>
{:else if message}
    {@const item = message}
    {@const fromParticipant = diagram.participants.find((p) => p.id === item.fromId)}
    {@const toParticipant = diagram.participants.find((p) => p.id === item.toId)}
    <div class="uml-fhead">
        <div class="uml-fkind"><span class="uml-pill seq-message">{t("seqPillMessage")}</span> {seqMsgKindShort(item.kind)}</div>
        <div class="uml-ftitle" data-testid="form-title">
            {fromParticipant ? seqParticipantDisplayName(model, fromParticipant) : "?"}
            {seqMsgKindGlyph(item.kind)}
            {toParticipant ? seqParticipantDisplayName(model, toParticipant) : "?"}
        </div>
    </div>
    <div class="uml-fbody">
        <label class="uml-fld">
            <span class="uml-flabel">{t("seqMsgKindLabel")}</span>
            <select class="uml-fselect" data-bind-change="seq.kind" value={item.kind} onchange={onMessageKindChange}>
                {#each SEQ_MESSAGE_KINDS as kind (kind)}
                    <option value={kind}>{kindLabel(kind)}</option>
                {/each}
            </select>
        </label>
        <label class="uml-fld">
            <span class="uml-flabel">{t("seqMsgFromLabel")}</span>
            <select class="uml-fselect" data-bind-change="seq.from" value={messageFromValue} onchange={(event) => onMessageEndpointChange(event, "from")}>
                {#each participantOptions as p (p.id)}
                    <option value={p.id}>{seqParticipantDisplayName(model, p)}</option>
                {/each}
            </select>
        </label>
        <label class="uml-fld">
            <span class="uml-flabel">{t("seqMsgToLabel")}</span>
            <select class="uml-fselect" data-bind-change="seq.to" value={messageToValue} onchange={(event) => onMessageEndpointChange(event, "to")}>
                {#each toOptions as p (p.id)}
                    <option value={p.id}>
                        {item.kind !== "reply" && p.id === item.fromId ? tf("seqMsgSelfCall", { name: seqParticipantDisplayName(model, p) }) : seqParticipantDisplayName(model, p)}
                    </option>
                {/each}
            </select>
        </label>
        <label class="uml-fld">
            <span class="uml-flabel">{t("seqMsgLabelLabel")}</span>
            <input
                bind:this={labelEl}
                class="uml-finput"
                data-bind="seq.label"
                value={item.label}
                maxlength={SEQ_MESSAGE_LABEL_MAX}
                autocomplete="off"
                aria-invalid={messageLabelInvalid ? "true" : "false"}
                oninput={onMessageLabelInput}
            />
            <div class="uml-ferr" role="alert" data-testid="seq-msg-label-error" hidden={!messageLabelInvalid}>{t("seqMsgLabelRequired")}</div>
        </label>
        <div class="uml-fstat" data-testid="seq-msg-desc">{kindDescription(item.kind)}</div>
        <div class="uml-ffoot uml-seq-quick-append">
            <button
                class="uml-btn sm primary-outline"
                type="button"
                data-act="seq-msg-next"
                data-testid="seq-msg-next"
                title={t("seqMsgNextTitle")}
                onclick={() => onChainFrom(item.toId)}
            >
                {t("seqMsgNext")}
            </button>
            <button
                class="uml-btn sm"
                type="button"
                data-act="seq-msg-reply"
                data-testid="seq-msg-reply"
                disabled={item.fromId === item.toId}
                title={item.fromId === item.toId ? t("seqMsgReplySelfTitle") : t("seqMsgReplyTitle")}
                onclick={() => onAppendReply(item.id)}
            >
                {t("seqMsgReply")}
            </button>
        </div>
        <div class="uml-ffoot">
            <button
                class="uml-btn sm"
                type="button"
                data-act="seq-msg-up"
                disabled={diagram.messages.findIndex((m) => m.id === item.id) <= 0}
                onclick={() => {
                    const diagramId = diagram.id;
                    const mid = item.id;
                    commitEdit((m) => {
                        const d = findSeqDiagram(m, diagramId);
                        if (!d) {
                            return;
                        }
                        const index = d.messages.findIndex((x) => x.id === mid);
                        if (index > 0) {
                            const [moved] = d.messages.splice(index, 1);
                            d.messages.splice(index - 1, 0, moved);
                        }
                    });
                }}
            >
                {t("seqMoveUp")}
            </button>
            <button
                class="uml-btn sm"
                type="button"
                data-act="seq-msg-down"
                disabled={diagram.messages.findIndex((m) => m.id === item.id) >= diagram.messages.length - 1}
                onclick={() => {
                    const diagramId = diagram.id;
                    const mid = item.id;
                    commitEdit((m) => {
                        const d = findSeqDiagram(m, diagramId);
                        if (!d) {
                            return;
                        }
                        const index = d.messages.findIndex((x) => x.id === mid);
                        if (index >= 0 && index < d.messages.length - 1) {
                            const [moved] = d.messages.splice(index, 1);
                            d.messages.splice(index + 1, 0, moved);
                        }
                    });
                }}
            >
                {t("seqMoveDown")}
            </button>
            <button class="uml-btn sm" type="button" data-act="seq-add-note-here" onclick={() => onAddNote(item.id)}>{t("seqAddNoteHere")}</button>
            <span class="uml-grow"></span>
            <button class="uml-btn sm danger" type="button" data-act="seq-del-message" aria-keyshortcuts="Delete" onclick={() => onDeleteMessage(diagram.id, item.id)}>
                {t("seqDeleteMessageTitle")}
            </button>
        </div>
    </div>
{:else if note}
    {@const item = note}
    <div class="uml-fhead">
        <div class="uml-fkind"><span class="uml-pill seq-note">{t("seqPillNote")}</span></div>
        <div class="uml-ftitle" data-testid="form-title">{seqNoteTreeName(item)}</div>
    </div>
    <div class="uml-fbody">
        <label class="uml-fld">
            <span class="uml-flabel">{t("seqNoteTextLabel")}</span>
            <textarea
                bind:this={noteTextEl}
                class="uml-ftextarea"
                class:is-invalid={noteErrorShown}
                data-bind="seq.noteText"
                rows="3"
                maxlength={SEQ_NOTE_MAX}
                aria-invalid={noteErrorShown ? "true" : "false"}
                oninput={onNoteTextInput}
                onblur={onNoteBlur}
            >{item.text}</textarea>
            <div class="uml-ferr" role="alert" data-testid="seq-note-text-error" hidden={!noteErrorShown}>{t("seqNoteTextRequired")}</div>
        </label>
        <label class="uml-fld">
            <span class="uml-flabel">{t("seqNoteAnchorLabel")}</span>
            <select class="uml-fselect" data-bind-change="seq.noteAnchor" value={item.messageId ?? ""} onchange={onNoteAnchorChange}>
                <option value="">{t("seqNoteAnchorTop")}</option>
                {#each diagram.messages as msg (msg.id)}
                    <option value={msg.id}>{seqMsgKindShort(msg.kind)} · {msg.label.trim() || t("seqUnnamedMessage")}</option>
                {/each}
            </select>
        </label>
        <span class="uml-fhint">{t("seqNoteHint")}</span>
        <div class="uml-ffoot">
            <button class="uml-btn sm danger" type="button" data-act="seq-del-note" aria-keyshortcuts="Delete" onclick={() => onDeleteNote(diagram.id, item.id)}>
                {t("seqDeleteNote")}
            </button>
        </div>
    </div>
{:else}
    {@const d = diagram}
    <div class="uml-fhead">
        <div class="uml-fkind"><span class="uml-pill seq-diagram">{t("seqPillDiagram")}</span></div>
        <div class="uml-ftitle" data-testid="form-title">{seqDiagramTreeName(d)}</div>
    </div>
    <div class="uml-fbody">
        <label class="uml-fld">
            <span class="uml-flabel">{t("seqNameLabel")}</span>
            <input
                bind:this={nameEl}
                class="uml-finput"
                data-bind="seq.name"
                value={d.name}
                maxlength={SEQ_NAME_MAX}
                autocomplete="off"
                aria-invalid={diagramNameInvalid ? "true" : "false"}
                oninput={onDiagramNameInput}
            />
            <div class="uml-ferr" role="alert" data-testid="seq-name-error" hidden={!diagramNameInvalid}>{t("seqNameRequired")}</div>
        </label>
        {#if diagrams.length > 1}
            <label class="uml-fld">
                <span class="uml-flabel">{t("seqSwitchDiagram")}</span>
                <select
                    class="uml-fselect"
                    data-bind-change="seq.activeId"
                    value={d.id}
                    onchange={(event) => onSwitchDiagram(event.currentTarget.value)}
                >
                    {#each diagrams as item (item.id)}
                        <option value={item.id}>{seqDiagramTreeName(item)}</option>
                    {/each}
                </select>
            </label>
        {/if}
        <div class="uml-fstat" data-testid="seq-diagram-stats">
            {tf("seqExportCounts", { participants: d.participants.length, messages: d.messages.length, notes: (d.notes ?? []).length })}
        </div>
        <div class="uml-ffoot">
            <button class="uml-btn sm" type="button" data-act="seq-add-note-form" title={t("seqAddNoteTitle")} onclick={() => onAddNote(null)}>{t("seqAddNote")}</button>
            <button class="uml-btn sm" type="button" data-act="seq-add-diagram-form" onclick={onAddDiagram}>{t("seqAddDiagram")}</button>
            <span class="uml-grow"></span>
            <button class="uml-btn sm danger" type="button" data-act="seq-del-diagram" aria-keyshortcuts="Delete" onclick={() => onDeleteDiagram(d.id)}>
                {t("seqDeleteDiagram")}
            </button>
        </div>
    </div>
{/if}
