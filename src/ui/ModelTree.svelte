<script lang="ts">
    import { onMount } from "svelte";
    import { noun, t, tf } from "@/i18n";
    import type { Selection } from "@/model/uml/operations";
    import { modelCounts } from "@/model/uml/sample";
    import { hasSequenceContent } from "@/model/uml/sequence";
    import { hasUseCaseContent, useCaseCounts } from "@/model/uml/useCase";
    import type { ClassifierKind, Model, PackageNode } from "@/model/uml/types";
    import {
        actorTreeName,
        boundaryTreeName,
        classifierTreeName,
        packageTreeName,
        seqDiagramTreeName,
        seqMessageSub,
        seqMessageTreeName,
        seqParticipantHasLiveRef,
        seqParticipantTreeName,
        seqNoteTreeName,
        useCaseTreeName,
        type SeqSelection,
        type SeqSelectionType,
        type UcSelection
    } from "./display";

    /** Group row id (`data-tree-group`) and its toggle key inside the collapsed set. */
    const UNASSIGNED_GROUP = "__unassigned__";
    const UNASSIGNED_KEY = "group:__unassigned__";
    /** v1.10 §20.3: category rows + use case tree toggle keys. */
    const CAT_CLASS_KEY = "cat:class";
    const CAT_USECASE_KEY = "cat:usecase";
    /** v1.17 §25.2 (0.12.0): third category + per-diagram collapse keys (`sd:<id>`). */
    const CAT_SEQUENCE_KEY = "cat:sequence";
    const UC_GROUP_ACTORS = "ucgroup:actors";
    const UC_GROUP_UNASSIGNED = "ucgroup:unassigned";

    type ActiveDiagram = "class" | "usecase" | "sequence";

    let {
        model,
        selection,
        ucSelection,
        seqSelection,
        activeSeqId = null,
        activeDiagram,
        collapsed,
        onSelect,
        onSelectUc,
        onSelectSeq,
        onActivateCat,
        onToggle,
        onAddPackage,
        onAddClass,
        onAddInterface,
        onAddActor,
        onAddUseCase,
        onAddBoundary,
        onAddSeqDiagram,
        onAddSeqParticipant,
        onAddSeqMessage
    }: {
        model: Model;
        selection: Selection | null;
        ucSelection: UcSelection | null;
        seqSelection?: SeqSelection | null;
        /** v1.17 §25.2 A3: active sequence diagram id (pure view state; first diagram when absent). */
        activeSeqId?: string | null;
        activeDiagram: ActiveDiagram;
        /** v1.9 §19 / v1.10 §20.3: collapsed tree keys — pure view state, never persisted. */
        collapsed: string[];
        onSelect: (selection: Selection) => void;
        onSelectUc: (selection: { type: "actor" | "usecase" | "boundary"; id: string }) => void;
        /** v1.17 §25.2 A2: select a sequence object (the panel switches the view / active diagram). */
        onSelectSeq?: (selection: { type: SeqSelectionType; id: string; diagramId: string }) => void;
        onActivateCat: (view: ActiveDiagram) => void;
        onToggle: (key: string) => void;
        onAddPackage: () => void;
        onAddClass: () => void;
        onAddInterface: () => void;
        onAddActor: () => void;
        onAddUseCase: () => void;
        onAddBoundary: () => void;
        onAddSeqDiagram?: () => void;
        onAddSeqParticipant?: () => void;
        onAddSeqMessage?: () => void;
    } = $props();

    interface TreeRow {
        kind: "package" | "classifier" | "section";
        id: string;
        type?: "package" | "classifier";
        classifierKind?: ClassifierKind;
        name: string;
        depth: number;
        abstract?: boolean;
        /** Toggle key for collapsible rows ("pkg:<id>" / "group:__unassigned__"). */
        toggleKey?: string;
        /** Has children → renders the 24×24 fold arrow + aria-expanded. */
        collapsible?: boolean;
        collapsed?: boolean;
    }

    const counts = $derived(modelCounts(model));
    const ucCounts = $derived(useCaseCounts(model.useCase ?? { actors: [], boundaries: [], useCases: [], relations: [] }));
    const hasClassContent = $derived(model.packages.length > 0 || model.classifiers.length > 0);
    const hasUcContent = $derived(hasUseCaseContent(model.useCase));
    /** v1.17 §25.2 A2 / AC-419: sequence branch — "has content" = any diagram exists (even a new empty one). */
    const seqList = $derived(model.sequence ?? []);
    const hasSeqContent = $derived(seqList.length > 0);
    const bothEmpty = $derived(!hasClassContent && !hasUcContent && !hasSeqContent);
    const classCatCollapsed = $derived(collapsed.includes(CAT_CLASS_KEY));
    const ucCatCollapsed = $derived(collapsed.includes(CAT_USECASE_KEY));
    const seqCatCollapsed = $derived(collapsed.includes(CAT_SEQUENCE_KEY));

    /** v1.17 §25.2 A3 / AC-420: counts for the current sequence diagram (「0 张时序图」 without any diagram). */
    const seqCountsText = $derived.by(() => {
        if (seqList.length === 0) {
            return t("seqCountsZero");
        }
        const active = activeSeqId ?? seqList[0].id;
        const diagram = seqList.find((item) => item.id === active) ?? seqList[0];
        return tf("treeCountsSequence", {
            diagrams: seqList.length,
            participants: diagram.participants.length,
            messages: diagram.messages.length
        });
    });

    const countsText = $derived(
        activeDiagram === "sequence"
            ? seqCountsText
            : activeDiagram === "usecase"
              ? tf("treeCountsUseCase", { actors: ucCounts.actors, useCases: ucCounts.useCases, boundaries: ucCounts.boundaries })
              : tf("treeCounts", {
                    pkgs: counts.packages,
                    classes: counts.classes,
                    interfaces: counts.interfaces,
                    pkgsNoun: noun("treeNounPackage", counts.packages),
                    classesNoun: noun("treeNounClass", counts.classes),
                    interfacesNoun: noun("treeNounInterface", counts.interfaces)
                })
    );

    // ---- Class diagram rows (under the 类图 category: depth shifted +1) ----

    const rows = $derived.by<TreeRow[]>(() => {
        const out: TreeRow[] = [];
        const collapsedSet = new Set(collapsed);
        const childrenOf = (parentId: string | null): PackageNode[] => model.packages.filter((pkg) => pkg.parentId === parentId);
        const pkgHasChildren = (pkgId: string): boolean =>
            model.packages.some((pkg) => pkg.parentId === pkgId) || model.classifiers.some((item) => item.packageId === pkgId);
        const classifierRow = (id: string, depth: number): TreeRow | null => {
            const classifier = model.classifiers.find((item) => item.id === id);
            if (!classifier) {
                return null;
            }
            return {
                kind: "classifier",
                type: "classifier",
                id: classifier.id,
                classifierKind: classifier.kind,
                name: classifierTreeName(classifier),
                depth,
                abstract: classifier.kind === "class" && classifier.abstract
            };
        };
        const walkPkg = (pkg: PackageNode, depth: number): void => {
            const toggleKey = `pkg:${pkg.id}`;
            const collapsible = pkgHasChildren(pkg.id);
            const isCollapsed = collapsible && collapsedSet.has(toggleKey);
            out.push({
                kind: "package",
                type: "package",
                id: pkg.id,
                name: packageTreeName(pkg),
                depth,
                toggleKey,
                collapsible,
                collapsed: isCollapsed
            });
            // v1.9 §19: a collapsed package only hides its subtree; its own state (and every
            // sub-package's own collapsed entry) is kept in the parent's collapsed key set.
            if (isCollapsed) {
                return;
            }
            for (const child of childrenOf(pkg.id)) {
                walkPkg(child, depth + 1);
            }
            for (const classifier of model.classifiers.filter((item) => item.packageId === pkg.id)) {
                const row = classifierRow(classifier.id, depth + 1);
                if (row) {
                    out.push(row);
                }
            }
        };
        for (const pkg of childrenOf(null)) {
            walkPkg(pkg, 0);
        }
        const unassigned = model.classifiers.filter((item) => item.packageId === null);
        if (unassigned.length > 0) {
            const groupCollapsed = collapsedSet.has(UNASSIGNED_KEY);
            out.push({
                kind: "section",
                id: UNASSIGNED_GROUP,
                name: t("sectionUnassigned"),
                depth: 0,
                toggleKey: UNASSIGNED_KEY,
                collapsible: true,
                collapsed: groupCollapsed
            });
            if (!groupCollapsed) {
                // v1.9: unassigned nodes are indented one level (depth 0 → 1), aligned with package children.
                for (const classifier of unassigned) {
                    const row = classifierRow(classifier.id, 1);
                    if (row) {
                        out.push(row);
                    }
                }
            }
        }
        return out;
    });

    // ---- Use case rows (under the 用例图 category, fixed order: boundaries → actors group → unassigned group) ----

    interface UcUseCaseRow {
        id: string;
        name: string;
    }

    const ucBoundaryRows = $derived.by(() => {
        const uc = model.useCase;
        if (!uc) {
            return [];
        }
        const collapsedSet = new Set(collapsed);
        return uc.boundaries.map((boundary) => {
            const toggleKey = `sb:${boundary.id}`;
            const kids: UcUseCaseRow[] = uc.useCases
                .filter((node) => node.boundaryId === boundary.id)
                .map((node) => ({ id: node.id, name: useCaseTreeName(node) }));
            const collapsible = kids.length > 0;
            return {
                id: boundary.id,
                name: boundaryTreeName(boundary),
                toggleKey,
                collapsible,
                collapsed: collapsible && collapsedSet.has(toggleKey),
                kids
            };
        });
    });
    const ucActorsCollapsed = $derived(collapsed.includes(UC_GROUP_ACTORS));
    const ucActorRows = $derived((model.useCase?.actors ?? []).map((actor) => ({ id: actor.id, name: actorTreeName(actor) })));
    const ucUnassignedRows = $derived(
        (model.useCase?.useCases ?? []).filter((node) => !node.boundaryId).map((node) => ({ id: node.id, name: useCaseTreeName(node) }))
    );
    const ucUnassignedCollapsed = $derived(collapsed.includes(UC_GROUP_UNASSIGNED));

    // ---- Selection / display helpers ----

    function isSelected(row: TreeRow): boolean {
        if (!selection || !row.type) {
            return false;
        }
        return selection.type === row.type && selection.id === row.id;
    }

    function isUcSelected(type: UcSelection["type"], id: string): boolean {
        return ucSelection !== null && ucSelection.type === type && ucSelection.id === id;
    }

    function isSeqSelected(type: SeqSelectionType, id: string): boolean {
        return seqSelection !== null && seqSelection?.type === type && seqSelection?.id === id;
    }

    /** v1.17 §25.2 A2: diagram row is highlighted when selected or when it is the active diagram with no selection. */
    function isSeqDiagramOn(diagramId: string): boolean {
        if (activeDiagram !== "sequence") {
            return false;
        }
        if (seqSelection) {
            return seqSelection.type === "seqDiagram" && seqSelection.id === diagramId;
        }
        return activeSeqId === null || activeSeqId === undefined ? seqList[0]?.id === diagramId : activeSeqId === diagramId;
    }

    function pad(depth: number): string {
        return `${6 + depth * 14}px`;
    }

    function arrowTitle(collapsedState: boolean): string {
        return collapsedState ? t("treeExpand") : t("treeCollapse");
    }

    function arrowAria(row: TreeRow): string {
        if (row.kind === "section") {
            return row.collapsed ? t("treeToggleGroupAriaExpand") : t("treeToggleGroupAria");
        }
        return row.collapsed ? tf("treeToggleAriaExpand", { name: row.name }) : tf("treeToggleAria", { name: row.name });
    }

    function catAria(cat: ActiveDiagram, collapsedState: boolean): string {
        const name = t(cat === "class" ? "viewTabClass" : cat === "usecase" ? "viewTabUseCase" : "viewTabSequence");
        return collapsedState ? tf("treeToggleUcAriaExpand", { name }) : tf("treeToggleUcAria", { name });
    }

    function ucRowAria(name: string, collapsedState: boolean): string {
        return collapsedState ? tf("treeToggleUcAriaExpand", { name }) : tf("treeToggleUcAria", { name });
    }

    function groupAria(kind: "actors" | "unassigned", collapsedState: boolean): string {
        if (kind === "actors") {
            return collapsedState ? t("treeToggleUcGroupAriaExpand") : t("treeToggleUcGroupAria");
        }
        return collapsedState ? t("treeToggleUcUnassignedAriaExpand") : t("treeToggleUcUnassignedAria");
    }

    function groupToggleKey(group: string): string {
        return group.startsWith("ucgroup:") ? group : `group:${group}`;
    }

    function rowKeyOf(el: Element): string | null {
        if (el.hasAttribute("data-tree-cat")) {
            return `cat:${el.getAttribute("data-tree-cat")}`;
        }
        const group = el.getAttribute("data-tree-group");
        if (group !== null) {
            return groupToggleKey(group);
        }
        if (el.hasAttribute("aria-expanded")) {
            return el.getAttribute("data-tree-row");
        }
        return null;
    }

    function selectClassRowEl(el: Element): void {
        const sel = el.getAttribute("data-sel") ?? "";
        const sep = sel.indexOf(":");
        if (sep < 0) {
            return;
        }
        const type = sel.slice(0, sep);
        const id = sel.slice(sep + 1);
        if (type === "package" || type === "classifier") {
            onSelect({ type, id } as Selection);
        }
    }

    function selectUcRowEl(el: Element): void {
        const raw = el.getAttribute("data-uc-sel") ?? "";
        const sep = raw.indexOf(":");
        if (sep < 0) {
            return;
        }
        const type = raw.slice(0, sep);
        const id = raw.slice(sep + 1);
        if (type === "actor" || type === "usecase" || type === "boundary") {
            onSelectUc({ type, id });
        }
    }

    /** v1.17 §25.2 A2: sequence rows carry `data-seq-sel="diagram|participant|message|note:<id>"` + `data-seq-diagram="<sd id>"`. */
    function selectSeqRowEl(el: Element): void {
        const raw = el.getAttribute("data-seq-sel") ?? "";
        const sep = raw.indexOf(":");
        if (sep < 0) {
            return;
        }
        const kind = raw.slice(0, sep);
        const id = raw.slice(sep + 1);
        const diagramId = el.getAttribute("data-seq-diagram") ?? "";
        const type: SeqSelectionType | null =
            kind === "diagram" ? "seqDiagram" : kind === "participant" ? "seqParticipant" : kind === "message" ? "seqMessage" : kind === "note" ? "seqNote" : null;
        if (type) {
            onSelectSeq?.({ type, id, diagramId: kind === "diagram" ? id : diagramId });
        }
    }

    function focusRowEl(el: Element | null): void {
        if (el && typeof (el as HTMLElement).focus === "function") {
            (el as HTMLElement).focus();
        }
    }

    // v1.9 §19 + v1.10 §20.3: tree interactions are delegated on the .uml-tree container so the
    // fold-arrow heat zone can live inside the row element (span, not a nested button). Listeners
    // are attached in onMount so the role="tree" container itself is not turned into a tab stop.
    let treeEl = $state<HTMLDivElement | undefined>();
    let lastRowClick = { t: 0, key: "" };
    let lastCatClick = { t: 0, key: "" };

    onMount(() => {
        const el = treeEl;
        if (!el) {
            return;
        }
        el.addEventListener("click", onTreeClick);
        el.addEventListener("keydown", onTreeKeyDown);
        return () => {
            el.removeEventListener("click", onTreeClick);
            el.removeEventListener("keydown", onTreeKeyDown);
        };
    });

    function onTreeClick(event: MouseEvent): void {
        const target = event.target as Element | null;
        if (!target || typeof target.closest !== "function") {
            return;
        }
        // Arrow heat zone: toggle only — never changes selection / active diagram / reveal.
        const toggleEl = target.closest("[data-tree-toggle]");
        if (toggleEl) {
            lastRowClick = { t: 0, key: "" };
            lastCatClick = { t: 0, key: "" };
            const key = toggleEl.getAttribute("data-tree-toggle");
            if (key) {
                onToggle(key);
            }
            return;
        }
        // v1.10 §20.3.1: category rows (类图 / 用例图) — click text = activate that diagram;
        // two clicks on the same category row (< 450ms) = collapse / expand.
        const catRowEl = target.closest("[data-tree-cat]");
        if (catRowEl) {
            const cat = catRowEl.getAttribute("data-tree-cat") as ActiveDiagram;
            const key = `cat:${cat}`;
            const now = performance.now();
            if (lastCatClick.t !== 0 && lastCatClick.key === key && now - lastCatClick.t < 450) {
                lastCatClick = { t: 0, key: "" };
                onToggle(key);
                focusRowEl(catRowEl);
                return;
            }
            lastCatClick = { t: now, key };
            onActivateCat(cat);
            focusRowEl(catRowEl);
            return;
        }
        // v1.17 §25.2 A2 (0.12.0): sequence rows — diagram / participant / message / note: click selects
        // (and switches to the sequence view); a double click on a diagram row toggles its children.
        const seqRowEl = target.closest("[data-seq-sel]");
        if (seqRowEl) {
            lastCatClick = { t: 0, key: "" };
            const raw = seqRowEl.getAttribute("data-seq-sel") ?? "";
            selectSeqRowEl(seqRowEl);
            const sdKey = seqRowEl.hasAttribute("aria-expanded") ? seqRowEl.getAttribute("data-tree-row") : null;
            const now = performance.now();
            if (sdKey) {
                if (lastRowClick.t !== 0 && lastRowClick.key === `S:${raw}` && now - lastRowClick.t < 450) {
                    lastRowClick = { t: 0, key: "" };
                    onToggle(sdKey);
                    focusRowEl(seqRowEl);
                    return;
                }
                lastRowClick = { t: now, key: `S:${raw}` };
            } else {
                lastRowClick = { t: 0, key: "" };
            }
            focusRowEl(seqRowEl);
            return;
        }
        // v1.10 §20.3.3: use case element rows (boundary / actor / use case) — select; a double
        // click on a collapsible boundary row toggles it.
        const ucRowEl = target.closest("[data-uc-sel]");
        if (ucRowEl) {
            lastCatClick = { t: 0, key: "" };
            const raw = ucRowEl.getAttribute("data-uc-sel") ?? "";
            selectUcRowEl(ucRowEl);
            const boundaryKey = ucRowEl.hasAttribute("aria-expanded") ? ucRowEl.getAttribute("data-tree-row") : null;
            const now = performance.now();
            if (boundaryKey) {
                if (lastRowClick.t !== 0 && lastRowClick.key === `U:${raw}` && now - lastRowClick.t < 450) {
                    lastRowClick = { t: 0, key: "" };
                    onToggle(boundaryKey);
                    focusRowEl(ucRowEl);
                    return;
                }
                lastRowClick = { t: now, key: `U:${raw}` };
            } else {
                lastRowClick = { t: 0, key: "" };
            }
            focusRowEl(ucRowEl);
            return;
        }
        // Group rows (未分包 / 参与者 / 未归属): not selectable; double-click toggles.
        const groupRow = target.closest("[data-tree-group]");
        if (groupRow) {
            lastCatClick = { t: 0, key: "" };
            const key = groupToggleKey(groupRow.getAttribute("data-tree-group") ?? "");
            const now = performance.now();
            if (lastRowClick.t !== 0 && lastRowClick.key === `G:${key}` && now - lastRowClick.t < 450) {
                lastRowClick = { t: 0, key: "" };
                onToggle(key);
                focusRowEl(groupRow);
                return;
            }
            lastRowClick = { t: now, key: `G:${key}` };
            return;
        }
        const row = target.closest("[data-sel]");
        if (!row) {
            return;
        }
        lastCatClick = { t: 0, key: "" };
        const selKey = row.getAttribute("data-sel") ?? "";
        // Single click selects (existing §2.2 behaviour); the second click of a double-click toggles
        // a collapsible package row (rows with aria-expanded). Node rows and leaf packages only select.
        selectClassRowEl(row);
        const collapsible = row.hasAttribute("aria-expanded");
        const toggleKey = collapsible ? rowKeyOf(row) : null;
        const now = performance.now();
        if (collapsible && toggleKey) {
            if (lastRowClick.t !== 0 && lastRowClick.key === `R:${selKey}` && now - lastRowClick.t < 450) {
                lastRowClick = { t: 0, key: "" };
                onToggle(toggleKey);
                focusRowEl(row);
                return;
            }
            lastRowClick = { t: now, key: `R:${selKey}` };
        } else {
            lastRowClick = { t: 0, key: "" };
        }
    }

    function onTreeKeyDown(event: KeyboardEvent): void {
        const target = event.target as Element | null;
        if (!target || typeof target.closest !== "function") {
            return;
        }
        const row = target.closest("[data-tree-cat],[data-uc-sel],[data-seq-sel],[data-tree-group],[data-tree-row],[data-sel]");
        if (!row) {
            return;
        }
        const isCat = row.hasAttribute("data-tree-cat");
        const ucSel = row.getAttribute("data-uc-sel");
        const isUcGroup = (row.getAttribute("data-tree-group") ?? "").startsWith("ucgroup:");
        const isClassGroup = row.hasAttribute("data-tree-group") && !isUcGroup;
        const isGroup = isClassGroup || isUcGroup;
        const toggleKey = rowKeyOf(row);
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            if (!row.hasAttribute("aria-expanded")) {
                return; // leaf row: no action
            }
            const expanded = row.getAttribute("aria-expanded") === "true";
            if ((event.key === "ArrowLeft" && expanded) || (event.key === "ArrowRight" && !expanded)) {
                event.preventDefault();
                if (toggleKey) {
                    onToggle(toggleKey);
                    focusRowEl(row);
                }
            }
            return;
        }
        if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            if (isCat) {
                onActivateCat(row.getAttribute("data-tree-cat") as ActiveDiagram);
                focusRowEl(row);
                return;
            }
            if (isGroup) {
                // Group rows: Enter / Space toggles collapse (focus stays on the group row).
                if (toggleKey) {
                    onToggle(toggleKey);
                    focusRowEl(row);
                }
                return;
            }
            if (ucSel !== null) {
                selectUcRowEl(row);
                focusRowEl(row);
                return;
            }
            if (row.hasAttribute("data-seq-sel")) {
                selectSeqRowEl(row);
                focusRowEl(row);
                return;
            }
            // Package rows (even collapsible ones) and classifier rows: Enter / Space only selects.
            selectClassRowEl(row);
            focusRowEl(row);
        }
    }
</script>

<aside id="uml-tree-pane" class="uml-pane uml-tree-pane" aria-label={t("treeAria")}>
    <div class="uml-pane-head">
        <span class="uml-pane-title">{t("paneTitleTree")}</span>
        <span class="uml-pane-sub" data-testid="tree-counts">{countsText}</span>
    </div>
    <div class="uml-tree-tools" data-tools={activeDiagram}>
        {#if activeDiagram === "class"}
            <button class="uml-btn sm" type="button" title={t("addPackageTitle")} data-testid="add-package" onclick={onAddPackage}>{t("addPackage")}</button>
            <button class="uml-btn sm" type="button" title={t("addClassTitle")} data-testid="add-class" onclick={onAddClass}>{t("addClass")}</button>
            <button class="uml-btn sm" type="button" title={t("addInterfaceTitle")} data-testid="add-interface" onclick={onAddInterface}>{t("addInterface")}</button>
        {:else if activeDiagram === "usecase"}
            <button class="uml-btn sm" type="button" title={t("ucAddActorTitle")} data-testid="add-actor" onclick={onAddActor}>{t("ucAddActor")}</button>
            <button class="uml-btn sm" type="button" title={t("ucAddUseCaseTitle")} data-testid="add-usecase" onclick={onAddUseCase}>{t("ucAddUseCase")}</button>
            <button class="uml-btn sm" type="button" title={t("ucAddBoundaryTitle")} data-testid="add-boundary" onclick={onAddBoundary}>{t("ucAddBoundary")}</button>
        {:else}
            <button class="uml-btn sm" type="button" title={t("seqAddDiagramTitle")} data-testid="btn-add-seq-diagram" onclick={onAddSeqDiagram}>{t("seqAddDiagram")}</button>
            <button class="uml-btn sm" type="button" title={t("seqAddParticipantTitle")} data-testid="btn-add-seq-participant" onclick={onAddSeqParticipant}>{t("seqAddParticipant")}</button>
            <button class="uml-btn sm" type="button" title={t("seqAddMessageTitle")} data-testid="btn-add-seq-message" onclick={onAddSeqMessage}>{t("seqAddMessage")}</button>
        {/if}
    </div>
    <div class="uml-tree" role="tree" aria-label={t("treeAria")} bind:this={treeEl}>
        {#if bothEmpty}
            <div class="uml-tree-empty" data-testid="tree-empty">{t("treeEmpty")}</div>
        {:else}
            <!-- v1.10 §20.3.1: fixed category rows 类图 / 用例图 -->
            <button
                class="uml-t-cat-row"
                class:on={activeDiagram === "class"}
                type="button"
                role="treeitem"
                tabindex="0"
                aria-level="1"
                aria-expanded={classCatCollapsed ? "false" : "true"}
                aria-selected={activeDiagram === "class" ? "true" : "false"}
                data-tree-cat="class"
                data-tree-row={CAT_CLASS_KEY}
                data-testid="tree-cat-class"
                style={`padding-left:${pad(0)}`}
            >
                <span
                    class="uml-t-arrow"
                    class:is-collapsed={classCatCollapsed}
                    role="img"
                    data-tree-toggle={CAT_CLASS_KEY}
                    title={arrowTitle(classCatCollapsed)}
                    aria-label={catAria("class", classCatCollapsed)}
                ></span>
                <span class="uml-t-ico class" aria-hidden="true">C</span>
                <span class="uml-t-name">{t("viewTabClass")}</span>
            </button>
            {#if !classCatCollapsed}
                {#if !hasClassContent}
                    <div class="uml-t-cat-empty" data-testid="tree-cat-class-empty">{t("treeCatClassEmpty")}</div>
                {:else}
                    {#each rows as row (row.kind + ":" + row.id)}
                        {#if row.kind === "section"}
                            <div
                                class="uml-t-section uml-t-section-row"
                                class:is-collapsed={row.collapsed}
                                role="treeitem"
                                tabindex="0"
                                aria-level={row.depth + 2}
                                aria-expanded={row.collapsed ? "false" : "true"}
                                aria-selected="false"
                                data-testid="tree-section"
                                data-tree-group={UNASSIGNED_GROUP}
                                style={`padding-left:${pad(row.depth + 1)}`}
                            ><span
                                    class="uml-t-arrow"
                                    class:is-collapsed={row.collapsed}
                                    role="img"
                                    data-tree-toggle={row.toggleKey}
                                    title={arrowTitle(!!row.collapsed)}
                                    aria-label={arrowAria(row)}
                                ></span><span class="uml-t-section-text">{row.name}</span></div>
                        {:else}
                            <button
                                class="uml-t-row"
                                class:on={isSelected(row)}
                                type="button"
                                role="treeitem"
                                tabindex="0"
                                aria-level={row.depth + 2}
                                aria-expanded={row.collapsible ? (row.collapsed ? "false" : "true") : undefined}
                                aria-selected={isSelected(row) ? "true" : "false"}
                                data-sel={`${row.type}:${row.id}`}
                                data-tree-row={row.kind === "package" ? row.toggleKey : undefined}
                                style={`padding-left:${pad(row.depth + 1)}`}
                            >
                                {#if row.collapsible}
                                    <span
                                        class="uml-t-arrow"
                                        class:is-collapsed={row.collapsed}
                                        role="img"
                                        data-tree-toggle={row.toggleKey}
                                        title={arrowTitle(!!row.collapsed)}
                                        aria-label={arrowAria(row)}
                                    ></span>
                                {:else}
                                    <span class="uml-t-arrow is-leaf" aria-hidden="true"></span>
                                {/if}
                                {#if row.kind === "package"}
                                    <span class="uml-t-ico pkg" aria-hidden="true"></span>
                                    <span class="uml-t-name">{row.name}</span>
                                    <span class="uml-t-sub">{t("treeSubPackage")}</span>
                                {:else}
                                    <span class="uml-t-ico" class:iface={row.classifierKind === "interface"} class:class={row.classifierKind !== "interface"} aria-hidden="true">
                                        {row.classifierKind === "interface" ? "I" : "C"}
                                    </span>
                                    <span class="uml-t-name" class:is-abstract={row.abstract}>{row.name}</span>
                                    {#if row.classifierKind === "interface"}
                                        <span class="uml-t-sub">{t("treeSubInterface")}</span>
                                    {/if}
                                {/if}
                            </button>
                        {/if}
                    {/each}
                {/if}
            {/if}

            <button
                class="uml-t-cat-row"
                class:on={activeDiagram === "usecase"}
                type="button"
                role="treeitem"
                tabindex="0"
                aria-level="1"
                aria-expanded={ucCatCollapsed ? "false" : "true"}
                aria-selected={activeDiagram === "usecase" ? "true" : "false"}
                data-tree-cat="usecase"
                data-tree-row={CAT_USECASE_KEY}
                data-testid="tree-cat-usecase"
                style={`padding-left:${pad(0)}`}
            >
                <span
                    class="uml-t-arrow"
                    class:is-collapsed={ucCatCollapsed}
                    role="img"
                    data-tree-toggle={CAT_USECASE_KEY}
                    title={arrowTitle(ucCatCollapsed)}
                    aria-label={catAria("usecase", ucCatCollapsed)}
                ></span>
                <span class="uml-t-ico iface" aria-hidden="true">U</span>
                <span class="uml-t-name">{t("viewTabUseCase")}</span>
            </button>
            {#if !ucCatCollapsed}
                {#if !hasUcContent}
                    <div class="uml-t-cat-empty" data-testid="tree-cat-usecase-empty">{t("treeCatUseCaseEmpty")}</div>
                {:else}
                    {#each ucBoundaryRows as boundary (boundary.id)}
                        <button
                            class="uml-t-row uml-t-uc-row uml-t-uc-boundary"
                            class:on={isUcSelected("boundary", boundary.id)}
                            type="button"
                            role="treeitem"
                            tabindex="0"
                            aria-level="2"
                            aria-selected={isUcSelected("boundary", boundary.id) ? "true" : "false"}
                            aria-expanded={boundary.collapsible ? (boundary.collapsed ? "false" : "true") : undefined}
                            data-uc-sel={`boundary:${boundary.id}`}
                            data-tree-row={boundary.toggleKey}
                            style={`padding-left:${pad(2)}`}
                        >
                            {#if boundary.collapsible}
                                <span
                                    class="uml-t-arrow"
                                    class:is-collapsed={boundary.collapsed}
                                    role="img"
                                    data-tree-toggle={boundary.toggleKey}
                                    title={arrowTitle(boundary.collapsed)}
                                    aria-label={ucRowAria(boundary.name, boundary.collapsed)}
                                ></span>
                            {:else}
                                <span class="uml-t-arrow is-leaf" aria-hidden="true"></span>
                            {/if}
                            <span class="uml-t-uc-ico boundary" aria-hidden="true">
                                <svg viewBox="0 0 18 18" width="16" height="16" aria-hidden="true">
                                    <rect x="1.5" y="3" width="15" height="12" rx="2" fill="#fff2cc" stroke="#c9b25c" stroke-width="1.3" />
                                    <rect x="1.5" y="3" width="15" height="4.4" rx="2" fill="#fff2cc" stroke="#c9b25c" stroke-width="1.2" />
                                </svg>
                            </span>
                            <span class="uml-t-name">{boundary.name}</span>
                            <span class="uml-t-sub">{t("treeSubBoundary")}</span>
                        </button>
                        {#if !boundary.collapsed}
                            {#each boundary.kids as kid (kid.id)}
                                <button
                                    class="uml-t-row uml-t-uc-row uml-t-uc-usecase"
                                    class:on={isUcSelected("usecase", kid.id)}
                                    type="button"
                                    role="treeitem"
                                    tabindex="0"
                                    aria-level="3"
                                    aria-selected={isUcSelected("usecase", kid.id) ? "true" : "false"}
                                    data-uc-sel={`usecase:${kid.id}`}
                                    style={`padding-left:${pad(3)}`}
                                >
                                    <span class="uml-t-arrow is-leaf" aria-hidden="true"></span>
                                    <span class="uml-t-uc-ico usecase" aria-hidden="true">
                                        <svg viewBox="0 0 18 18" width="16" height="16" aria-hidden="true">
                                            <ellipse cx="9" cy="9" rx="7" ry="4.4" fill="#dae8fc" stroke="#6c8ebf" stroke-width="1.3" />
                                        </svg>
                                    </span>
                                    <span class="uml-t-name">{kid.name}</span>
                                </button>
                            {/each}
                        {/if}
                    {/each}
                    {#if ucActorRows.length > 0}
                        <div
                            class="uml-t-uc-group"
                            class:is-collapsed={ucActorsCollapsed}
                            role="treeitem"
                            tabindex="0"
                            aria-level="2"
                            aria-expanded={ucActorsCollapsed ? "false" : "true"}
                            aria-selected="false"
                            data-tree-group={UC_GROUP_ACTORS}
                            data-testid="tree-uc-actors-group"
                            style={`padding-left:${pad(2)}`}
                        ><span
                                class="uml-t-arrow"
                                class:is-collapsed={ucActorsCollapsed}
                                role="img"
                                data-tree-toggle={UC_GROUP_ACTORS}
                                title={arrowTitle(ucActorsCollapsed)}
                                aria-label={groupAria("actors", ucActorsCollapsed)}
                            ></span><span class="uml-t-section-text">{t("ucGroupActors")}</span></div>
                        {#if !ucActorsCollapsed}
                            {#each ucActorRows as actor (actor.id)}
                                <button
                                    class="uml-t-row uml-t-uc-row uml-t-uc-actor"
                                    class:on={isUcSelected("actor", actor.id)}
                                    type="button"
                                    role="treeitem"
                                    tabindex="0"
                                    aria-level="3"
                                    aria-selected={isUcSelected("actor", actor.id) ? "true" : "false"}
                                    data-uc-sel={`actor:${actor.id}`}
                                    style={`padding-left:${pad(3)}`}
                                >
                                    <span class="uml-t-arrow is-leaf" aria-hidden="true"></span>
                                    <span class="uml-t-uc-ico actor" aria-hidden="true">
                                        <svg viewBox="0 0 18 18" width="16" height="16" aria-hidden="true">
                                            <circle cx="9" cy="4.2" r="2.6" fill="none" stroke="currentColor" stroke-width="1.5" />
                                            <path d="M9 6.8v5M4.5 9h9M9 11.8 5.8 16M9 11.8 12.2 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
                                        </svg>
                                    </span>
                                    <span class="uml-t-name">{actor.name}</span>
                                </button>
                            {/each}
                        {/if}
                    {/if}
                    {#if ucUnassignedRows.length > 0}
                        <div
                            class="uml-t-uc-group"
                            class:is-collapsed={ucUnassignedCollapsed}
                            role="treeitem"
                            tabindex="0"
                            aria-level="2"
                            aria-expanded={ucUnassignedCollapsed ? "false" : "true"}
                            aria-selected="false"
                            data-tree-group={UC_GROUP_UNASSIGNED}
                            data-testid="tree-uc-unassigned-group"
                            style={`padding-left:${pad(2)}`}
                        ><span
                                class="uml-t-arrow"
                                class:is-collapsed={ucUnassignedCollapsed}
                                role="img"
                                data-tree-toggle={UC_GROUP_UNASSIGNED}
                                title={arrowTitle(ucUnassignedCollapsed)}
                                aria-label={groupAria("unassigned", ucUnassignedCollapsed)}
                            ></span><span class="uml-t-section-text">{t("ucGroupUnassigned")}</span></div>
                        {#if !ucUnassignedCollapsed}
                            {#each ucUnassignedRows as kid (kid.id)}
                                <button
                                    class="uml-t-row uml-t-uc-row uml-t-uc-usecase"
                                    class:on={isUcSelected("usecase", kid.id)}
                                    type="button"
                                    role="treeitem"
                                    tabindex="0"
                                    aria-level="3"
                                    aria-selected={isUcSelected("usecase", kid.id) ? "true" : "false"}
                                    data-uc-sel={`usecase:${kid.id}`}
                                    style={`padding-left:${pad(3)}`}
                                >
                                    <span class="uml-t-arrow is-leaf" aria-hidden="true"></span>
                                    <span class="uml-t-uc-ico usecase" aria-hidden="true">
                                        <svg viewBox="0 0 18 18" width="16" height="16" aria-hidden="true">
                                            <ellipse cx="9" cy="9" rx="7" ry="4.4" fill="#dae8fc" stroke="#6c8ebf" stroke-width="1.3" />
                                        </svg>
                                    </span>
                                    <span class="uml-t-name">{kid.name}</span>
                                </button>
                            {/each}
                        {/if}
                    {/if}
                {/if}
            {/if}

            <!-- v1.17 §25.2 A2 (0.12.0): fixed third category row 时序图 -->
            <button
                class="uml-t-cat-row"
                class:on={activeDiagram === "sequence"}
                type="button"
                role="treeitem"
                tabindex="0"
                aria-level="1"
                aria-expanded={seqCatCollapsed ? "false" : "true"}
                aria-selected={activeDiagram === "sequence" ? "true" : "false"}
                data-tree-cat="sequence"
                data-tree-row={CAT_SEQUENCE_KEY}
                data-testid="tree-cat-sequence"
                style={`padding-left:${pad(0)}`}
            >
                <span
                    class="uml-t-arrow"
                    class:is-collapsed={seqCatCollapsed}
                    role="img"
                    data-tree-toggle={CAT_SEQUENCE_KEY}
                    title={arrowTitle(seqCatCollapsed)}
                    aria-label={catAria("sequence", seqCatCollapsed)}
                ></span>
                <span class="uml-t-ico seq" aria-hidden="true">S</span>
                <span class="uml-t-name">{t("viewTabSequence")}</span>
            </button>
            {#if !seqCatCollapsed}
                {#if !hasSeqContent}
                    <div class="uml-t-cat-empty" data-testid="tree-cat-sequence-empty">{t("treeCatSequenceEmpty")}</div>
                {:else}
                    {#each seqList as diagram (diagram.id)}
                        {@const sdKey = `sd:${diagram.id}`}
                        {@const kidCount = diagram.participants.length + diagram.messages.length + (diagram.notes ?? []).length}
                        {@const sdCollapsed = kidCount > 0 && collapsed.includes(sdKey)}
                        <button
                            class="uml-t-row uml-t-seq-row uml-t-seq-diagram"
                            class:on={isSeqDiagramOn(diagram.id)}
                            type="button"
                            role="treeitem"
                            tabindex="0"
                            aria-level="2"
                            aria-expanded={kidCount > 0 ? (sdCollapsed ? "false" : "true") : undefined}
                            aria-selected={isSeqDiagramOn(diagram.id) ? "true" : "false"}
                            data-seq-sel={`diagram:${diagram.id}`}
                            data-seq-diagram={diagram.id}
                            data-seq-row="diagram"
                            data-tree-row={kidCount > 0 ? sdKey : undefined}
                            data-testid={`tree-sd-${diagram.id}`}
                            style={`padding-left:${pad(1)}`}
                        >
                            {#if kidCount > 0}
                                <span
                                    class="uml-t-arrow"
                                    class:is-collapsed={sdCollapsed}
                                    role="img"
                                    data-tree-toggle={sdKey}
                                    title={arrowTitle(sdCollapsed)}
                                    aria-label={ucRowAria(seqDiagramTreeName(diagram), sdCollapsed)}
                                ></span>
                            {:else}
                                <span class="uml-t-arrow is-leaf" aria-hidden="true"></span>
                            {/if}
                            <span class="uml-t-seq-ico diagram" aria-hidden="true">
                                <svg viewBox="0 0 18 18" width="16" height="16" aria-hidden="true">
                                    <rect x="2" y="2.5" width="14" height="13" rx="2" fill="#e0f2fe" stroke="#7dd3fc" stroke-width="1.2" />
                                    <path d="M5 6h8M5 9h8M5 12h8" stroke="#075985" stroke-width="1.2" />
                                </svg>
                            </span>
                            <span class="uml-t-name">{seqDiagramTreeName(diagram)}</span>
                            <span class="uml-t-sub">{t("treeSubSequence")}</span>
                        </button>
                        {#if !sdCollapsed}
                            {#each diagram.participants as participant (participant.id)}
                                <button
                                    class="uml-t-row uml-t-seq-row uml-t-seq-participant"
                                    class:on={isSeqSelected("seqParticipant", participant.id)}
                                    type="button"
                                    role="treeitem"
                                    tabindex="0"
                                    aria-level="3"
                                    aria-selected={isSeqSelected("seqParticipant", participant.id) ? "true" : "false"}
                                    data-seq-sel={`participant:${participant.id}`}
                                    data-seq-diagram={diagram.id}
                                    data-seq-row="participant"
                                    data-testid={`tree-seq-participant-${participant.id}`}
                                    style={`padding-left:${pad(2)}`}
                                >
                                    <span class="uml-t-arrow is-leaf" aria-hidden="true"></span>
                                    <span class="uml-t-seq-ico participant" aria-hidden="true">
                                        <svg viewBox="0 0 18 18" width="16" height="16" aria-hidden="true">
                                            <rect x="2" y="4" width="14" height="10" rx="2.5" fill="#dae8fc" stroke="#6c8ebf" stroke-width="1.3" />
                                        </svg>
                                    </span>
                                    <span class="uml-t-name">{seqParticipantTreeName(model, participant)}</span>
                                    {#if seqParticipantHasLiveRef(model, participant)}
                                        <span class="uml-t-sub">{t("seqRefBadge")}</span>
                                    {/if}
                                </button>
                            {/each}
                            {#each diagram.messages as message (message.id)}
                                <button
                                    class="uml-t-row uml-t-seq-row uml-t-seq-message"
                                    class:on={isSeqSelected("seqMessage", message.id)}
                                    type="button"
                                    role="treeitem"
                                    tabindex="0"
                                    aria-level="3"
                                    aria-selected={isSeqSelected("seqMessage", message.id) ? "true" : "false"}
                                    data-seq-sel={`message:${message.id}`}
                                    data-seq-diagram={diagram.id}
                                    data-seq-row="message"
                                    data-testid={`tree-seq-message-${message.id}`}
                                    style={`padding-left:${pad(2)}`}
                                >
                                    <span class="uml-t-arrow is-leaf" aria-hidden="true"></span>
                                    <span class="uml-t-seq-ico message" aria-hidden="true">
                                        <svg viewBox="0 0 18 18" width="16" height="16" aria-hidden="true">
                                            <path d="M2 9h11" stroke={message.kind === "reply" ? "#475569" : "#2563eb"} stroke-width="1.4" stroke-dasharray={message.kind === "reply" ? "3 2" : "0"} />
                                            <path d="M11 6l4 3-4 3" fill="none" stroke={message.kind === "reply" ? "#475569" : "#2563eb"} stroke-width="1.4" />
                                        </svg>
                                    </span>
                                    <span class="uml-t-name">{seqMessageTreeName(message)}</span>
                                    <span class="uml-t-sub">{seqMessageSub(model, diagram, message)}</span>
                                </button>
                            {/each}
                            {#each diagram.notes ?? [] as note (note.id)}
                                <button
                                    class="uml-t-row uml-t-seq-row uml-t-seq-note"
                                    class:on={isSeqSelected("seqNote", note.id)}
                                    type="button"
                                    role="treeitem"
                                    tabindex="0"
                                    aria-level="3"
                                    aria-selected={isSeqSelected("seqNote", note.id) ? "true" : "false"}
                                    data-seq-sel={`note:${note.id}`}
                                    data-seq-diagram={diagram.id}
                                    data-seq-row="note"
                                    data-testid={`tree-seq-note-${note.id}`}
                                    style={`padding-left:${pad(2)}`}
                                >
                                    <span class="uml-t-arrow is-leaf" aria-hidden="true"></span>
                                    <span class="uml-t-seq-ico note" aria-hidden="true">
                                        <svg viewBox="0 0 18 18" width="16" height="16" aria-hidden="true">
                                            <rect x="3" y="3" width="12" height="12" rx="2.5" fill="#f5f0ff" stroke="#9c85d6" stroke-width="1.3" />
                                        </svg>
                                    </span>
                                    <span class="uml-t-name">{seqNoteTreeName(note)}</span>
                                    <span class="uml-t-sub">{t("seqPillNote")}</span>
                                </button>
                            {/each}
                        {/if}
                    {/each}
                {/if}
            {/if}
        {/if}
    </div>
    <div class="uml-tree-legend" data-tree-legend={activeDiagram}>
        {#if activeDiagram === "class"}
            <span><i class="uml-lg-sq class"></i>{t("legendClass")}</span>
            <span><i class="uml-lg-sq iface"></i>{t("legendInterface")}</span>
            <span><i class="uml-lg-sq pkg"></i>{t("legendPackage")}</span>
        {:else if activeDiagram === "usecase"}
            <span><i class="uml-lg-sq uc-actor"></i>{t("ucLegendActor")}</span>
            <span><i class="uml-lg-sq uc-usecase"></i>{t("ucLegendUseCase")}</span>
            <span><i class="uml-lg-sq uc-boundary"></i>{t("ucLegendBoundary")}</span>
        {:else}
            <span><i class="uml-lg-sq seq-participant"></i>{t("seqLegendParticipant")}</span>
            <span><i class="uml-lg-sq seq-message"></i>{t("seqLegendMessage")}</span>
            <span><i class="uml-lg-sq seq-note"></i>{t("seqLegendNote")}</span>
        {/if}
    </div>
</aside>
