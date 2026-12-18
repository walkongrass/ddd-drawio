<script lang="ts">
    import { noun, t, tf } from "@/i18n";
    import type { Selection } from "@/model/uml/operations";
    import { modelCounts } from "@/model/uml/sample";
    import type { ClassifierKind, Model, PackageNode } from "@/model/uml/types";
    import { classifierTreeName, packageTreeName } from "./display";

    let {
        model,
        selection,
        onSelect,
        onAddPackage,
        onAddClass,
        onAddInterface
    }: {
        model: Model;
        selection: Selection | null;
        onSelect: (selection: Selection) => void;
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
    }

    const counts = $derived(modelCounts(model));
    const isEmpty = $derived(model.packages.length === 0 && model.classifiers.length === 0);

    const rows = $derived.by<TreeRow[]>(() => {
        const out: TreeRow[] = [];
        const childrenOf = (parentId: string | null): PackageNode[] => model.packages.filter((pkg) => pkg.parentId === parentId);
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
            out.push({ kind: "package", type: "package", id: pkg.id, name: packageTreeName(pkg), depth });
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
            out.push({ kind: "section", id: "__unassigned__", name: t("sectionUnassigned"), depth: 0 });
            for (const classifier of unassigned) {
                const row = classifierRow(classifier.id, 0);
                if (row) {
                    out.push(row);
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

    function onRowClick(row: TreeRow): void {
        if (!row.type) {
            return;
        }
        onSelect({ type: row.type, id: row.id } as Selection);
    }

    function pad(depth: number): string {
        return `${6 + depth * 14}px`;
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
    <div class="uml-tree" role="tree" aria-label={t("treeAria")}>
        {#if isEmpty}
            <div class="uml-tree-empty" data-testid="tree-empty">{t("treeEmpty")}</div>
        {:else}
            {#each rows as row (row.kind + ":" + row.id)}
                {#if row.kind === "section"}
                    <div class="uml-t-section" role="presentation" data-testid="tree-section">{row.name}</div>
                {:else}
                    <button
                        class="uml-t-row"
                        class:on={isSelected(row)}
                        type="button"
                        role="treeitem"
                        aria-selected={isSelected(row) ? "true" : "false"}
                        data-sel={`${row.type}:${row.id}`}
                        style={`padding-left:${pad(row.depth)}`}
                        onclick={() => onRowClick(row)}
                    >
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
