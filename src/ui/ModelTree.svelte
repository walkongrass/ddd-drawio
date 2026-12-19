<script lang="ts">
    import { onMount } from "svelte";
    import { noun, t, tf } from "@/i18n";
    import type { Selection } from "@/model/uml/operations";
    import { modelCounts } from "@/model/uml/sample";
    import type { ClassifierKind, Model, PackageNode } from "@/model/uml/types";
    import { classifierTreeName, packageTreeName } from "./display";

    /** Group row id (`data-tree-group`) and its toggle key inside the collapsed set. */
    const UNASSIGNED_GROUP = "__unassigned__";
    const UNASSIGNED_KEY = "group:__unassigned__";

    let {
        model,
        selection,
        collapsed,
        onSelect,
        onToggle,
        onAddPackage,
        onAddClass,
        onAddInterface
    }: {
        model: Model;
        selection: Selection | null;
        /** v1.9 §19: collapsed tree keys ("pkg:<id>" / "group:__unassigned__") — pure view state. */
        collapsed: string[];
        onSelect: (selection: Selection) => void;
        onToggle: (key: string) => void;
        onAddPackage: () => void;
        onAddClass: () => void;
        onAddInterface: () => void;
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
    const isEmpty = $derived(model.packages.length === 0 && model.classifiers.length === 0);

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

    function isSelected(row: TreeRow): boolean {
        if (!selection || !row.type) {
            return false;
        }
        return selection.type === row.type && selection.id === row.id;
    }

    function pad(depth: number): string {
        return `${6 + depth * 14}px`;
    }

    function arrowTitle(row: TreeRow): string {
        return row.collapsed ? t("treeExpand") : t("treeCollapse");
    }

    function arrowAria(row: TreeRow): string {
        if (row.kind === "section") {
            return row.collapsed ? t("treeToggleGroupAriaExpand") : t("treeToggleGroupAria");
        }
        return row.collapsed ? tf("treeToggleAriaExpand", { name: row.name }) : tf("treeToggleAria", { name: row.name });
    }

    function rowKeyOf(el: Element): string | null {
        const group = el.getAttribute("data-tree-group");
        if (group !== null) {
            return `group:${group}`;
        }
        if (el.hasAttribute("aria-expanded")) {
            return el.getAttribute("data-tree-row");
        }
        return null;
    }

    function selectRowEl(el: Element): void {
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

    function focusRowEl(el: Element | null): void {
        if (el && typeof (el as HTMLElement).focus === "function") {
            (el as HTMLElement).focus();
        }
    }

    // v1.9 §19 (0.6.0): tree interactions are delegated on the .uml-tree container so the fold-arrow
    // heat zone can live inside the row button (span, not a nested button). Listeners are attached in
    // onMount (like the canvas pointer capture in ModelPanel) so the role="tree" container itself is
    // not turned into a tab stop.
    let treeEl = $state<HTMLDivElement | undefined>();
    let lastRowClick = { t: 0, key: "" };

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
        // Arrow heat zone: toggle only — never changes selection, never triggers reveal, no scroll,
        // and does not count as the first click of a row double-click (each arrow click toggles once).
        const toggleEl = target.closest("[data-tree-toggle]");
        if (toggleEl) {
            lastRowClick = { t: 0, key: "" };
            const key = toggleEl.getAttribute("data-tree-toggle");
            if (key) {
                onToggle(key);
            }
            return;
        }
        // 「未分包」group row: not selectable; double-click (two clicks on the same row < 450ms) toggles.
        const groupRow = target.closest("[data-tree-group]");
        if (groupRow) {
            const key = `group:${groupRow.getAttribute("data-tree-group") ?? ""}`;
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
        const selKey = row.getAttribute("data-sel") ?? "";
        // Single click selects (existing §2.2 behaviour); the second click of a double-click toggles
        // a collapsible package row (rows with aria-expanded). Node rows and leaf packages only select.
        selectRowEl(row);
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
        const row = target.closest("[data-tree-row],[data-tree-group],[data-sel]");
        if (!row) {
            return;
        }
        const isGroup = row.hasAttribute("data-tree-group");
        const toggleKey = rowKeyOf(row);
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            if (!row.hasAttribute("aria-expanded")) {
                return; // leaf package / classifier row: no action
            }
            const expanded = row.getAttribute("aria-expanded") === "true";
            if ((event.key === "ArrowLeft" && expanded) || (event.key === "ArrowRight" && !expanded)) {
                event.preventDefault();
                if (toggleKey) {
                    onToggle(toggleKey);
                    focusRowEl(row); // the row element stays mounted → focus remains on it
                }
            }
            return;
        }
        if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            if (isGroup) {
                // 「未分包」group row: Enter / Space toggles collapse (focus stays on the group row).
                if (toggleKey) {
                    onToggle(toggleKey);
                    focusRowEl(row);
                }
                return;
            }
            // Package rows (even collapsible ones) and classifier rows: Enter / Space only selects.
            selectRowEl(row);
            focusRowEl(row);
        }
    }
</script>

<aside id="uml-tree-pane" class="uml-pane uml-tree-pane" aria-label={t("treeAria")}>
    <div class="uml-pane-head">
        <span class="uml-pane-title">{t("paneTitleTree")}</span>
        <span class="uml-pane-sub" data-testid="tree-counts">{tf("treeCounts", { pkgs: counts.packages, classes: counts.classes, interfaces: counts.interfaces, pkgsNoun: noun("treeNounPackage", counts.packages), classesNoun: noun("treeNounClass", counts.classes), interfacesNoun: noun("treeNounInterface", counts.interfaces) })}</span>
    </div>
    <div class="uml-tree-tools">
        <button class="uml-btn sm" type="button" title={t("addPackageTitle")} data-testid="add-package" onclick={onAddPackage}>{t("addPackage")}</button>
        <button class="uml-btn sm" type="button" title={t("addClassTitle")} data-testid="add-class" onclick={onAddClass}>{t("addClass")}</button>
        <button class="uml-btn sm" type="button" title={t("addInterfaceTitle")} data-testid="add-interface" onclick={onAddInterface}>{t("addInterface")}</button>
    </div>
    <div class="uml-tree" role="tree" aria-label={t("treeAria")} bind:this={treeEl}>
        {#if isEmpty}
            <div class="uml-tree-empty" data-testid="tree-empty">{t("treeEmpty")}</div>
        {:else}
            {#each rows as row (row.kind + ":" + row.id)}
                {#if row.kind === "section"}
                    <div
                        class="uml-t-section uml-t-section-row"
                        class:is-collapsed={row.collapsed}
                        role="treeitem"
                        tabindex="0"
                        aria-level={row.depth + 1}
                        aria-expanded={row.collapsed ? "false" : "true"}
                        aria-selected="false"
                        data-testid="tree-section"
                        data-tree-group={UNASSIGNED_GROUP}
                        style={`padding-left:${pad(row.depth)}`}
                    ><span
                            class="uml-t-arrow"
                            class:is-collapsed={row.collapsed}
                            role="img"
                            data-tree-toggle={row.toggleKey}
                            title={arrowTitle(row)}
                            aria-label={arrowAria(row)}
                        ></span><span class="uml-t-section-text">{row.name}</span></div>
                {:else}
                    <button
                        class="uml-t-row"
                        class:on={isSelected(row)}
                        type="button"
                        role="treeitem"
                        tabindex="0"
                        aria-level={row.depth + 1}
                        aria-expanded={row.collapsible ? (row.collapsed ? "false" : "true") : undefined}
                        aria-selected={isSelected(row) ? "true" : "false"}
                        data-sel={`${row.type}:${row.id}`}
                        data-tree-row={row.kind === "package" ? row.toggleKey : undefined}
                        style={`padding-left:${pad(row.depth)}`}
                    >
                        {#if row.collapsible}
                            <span
                                class="uml-t-arrow"
                                class:is-collapsed={row.collapsed}
                                role="img"
                                data-tree-toggle={row.toggleKey}
                                title={arrowTitle(row)}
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
    </div>
    <div class="uml-tree-legend">
        <span><i class="uml-lg-sq class"></i>{t("legendClass")}</span>
        <span><i class="uml-lg-sq iface"></i>{t("legendInterface")}</span>
        <span><i class="uml-lg-sq pkg"></i>{t("legendPackage")}</span>
    </div>
</aside>
