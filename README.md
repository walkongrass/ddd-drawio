# UML-DDD

Version 0.2.0 · Requires SiYuan 3.8.3 or later (desktop / browser desktop)

A lightweight UML class diagram modeler for SiYuan with multiple projects and one-way export to a single-page Draw.io (`.drawio`) file that you can keep editing in draw.io / diagrams.net.

> **Install**: open **Settings → Marketplace → Plugins** in SiYuan, search for "UML-DDD" and install; alternatively get `package.zip` from the GitHub repository (from a release page, or clone the repo and run `pnpm install && pnpm build`), then choose one of:
> - **Install local package**: open **Settings → Marketplace → Downloaded** (on first use of the marketplace, click "Trust" to accept the third-party plugin disclaimer), click **Install local package** in the toolbar and pick `package.zip` (or drag the `.zip` into that area), then enable "UML-DDD" when prompted. Update the same way by installing a newer `package.zip` over the old one.
> - **Manual install**: unzip `package.zip` into `<workspace>/data/plugins/ddd-drawio/` (the folder must contain `plugin.json`, `index.js`, `index.css`, `i18n/`), restart SiYuan, then enable (and trust) the plugin under **Settings → Marketplace → Downloaded**.
>
> **Opening the panel**: after enabling the plugin, click the "UML-DDD" icon on the right of the top bar to open the modeling panel. You can also open the command palette (Alt+Shift+P, Option+Shift+P on macOS) and run "Open UML-DDD panel" or "Export Draw.io (.drawio)" (which opens the panel and the export dialog directly). The panel opens as its own tab; opening it again focuses the existing tab. The class-diagram workspace is ready immediately — there is no diagram-type switcher.

## New in 0.2.0

- **Multiple UML projects**: the top bar shows Project [name ▾] — the name field renames the current project directly; ▾ opens the project list with switch / ✎ rename / ⧉ copy / ✕ delete / ＋ New project (the last remaining project cannot be deleted). New projects default to "Untitled" and copies to "<name> Copy" (numbered on collisions); both are appended and activated immediately with the name field focused. Switching flushes the current project first (a failed save blocks the switch and keeps the "Save failed + Retry" status) and then clears the selection, resets zoom to 100% and scrolls the canvas back to the top-left. Load sample / Clear model only affect the current project and keep its name.
- **Double-click to create**: double-click blank canvas space (including blank space inside a package) → a Class / Interface / Package menu opens near the pointer; the new element lands near the double-click point and automatically avoids existing class / interface / package boxes (gap ≥ 8px), growing its package when created inside one.
- **Auto-hiding ＋ link handle**: hidden by default and never intercepts clicks; shown while hovering a class / interface box or while dragging a link from it (and on the selected node on touch devices).
- **Inline canvas editing**: double-click a class / interface name or a package tab (or press F2 with it selected) to rename in place; double-click an attribute / method section to add a row right on the canvas (Enter keeps entering rows; the box and its packages grow live; saved once when closed).
- **Class / interface box resize**: drag the 8 handles of a selected class / interface (minimum = natural content size); dragging larger to the right / down grows the parent package to box + 16 and ancestors follow; Reset layout restores the natural size.
- **Automatic package growth**: dragging a class / interface or a sub-package inside a package is no longer clamped by the old box (left / top inner padding 16 / 34 is kept); resizing a sub-package grows its ancestors as well.
- **Directed association (7th relation)**: solid line with an open arrowhead at the target, with optional label and endpoint multiplicities; coexists with Association.
- **Association class**: select a relation line and attach a third class / interface as its association class (or click ＋ New association class — it lands below the relation midpoint); a grey dashed connector links the relation midpoint to the association class and is exported as its own dashed edge.
- **Automatic migration**: on first open after upgrading, a legacy single `model.json` becomes the first project (original name, empty name kept empty; content and manual layout preserved) and the old file is kept untouched as a backup.

## One-way export (important)

Every export **regenerates the whole `.drawio` file from the current model**: layout and coordinates are computed deterministically, so exporting the same model twice yields byte-identical files except for the `modified` timestamp. Manual edits you make in draw.io / diagrams.net are **never written back** to the SiYuan model; exporting again re-runs the layout and asks you in the system Save As dialog whether to overwrite. To keep manual edits, save under a different file name.

The export contains: package names, package geometry (including manual position / size overrides); manual class / interface positions and manual sizes; class / interface names; the abstract-class marker; every attribute / method line (with visibility symbol and static / abstract styling); relation line styles; relation labels; source / target multiplicities; the association-class dashed connector. The raw member text in the model (including `{static}` / `{abstract}` markers) is kept as typed — the markers are only hidden in the drawing.

## About the exported file

- Uncompressed XML with a single page `<diagram id="class-diagram">` (named "类图" in the Chinese UI / "Class Diagram" in the English UI); `agent="siyuan-uml-class-diagram"`, text-diff friendly.
- **Packages**: transparent dashed container with a `«package» name` tab at the top-left; nestable (child packages / class boxes have `parent` pointing at their package and relative coordinates). Manual moves / resizes are exported as the package's relative geometry and size; a root package dragged past the left / top edge is emitted after the whole diagram is normalized, so every page coordinate stays non-negative and the page grows to fit.
- **Classes / interfaces**: native draw.io `swimlane` boxes with three compartments (name / attributes / methods); interfaces get the two-line `«interface»` header, abstract class names are italic; `{static}` members are underlined and `{abstract}` members italic; an empty compartment keeps a thin band; every member row is its own child cell, so it can be edited in place in draw.io and moves with its box. Manually dragged class / interface boxes keep their `parent` (their package or the root layer) and are exported at their final layout box (relative to the package origin inside a package, root coordinates when unassigned — all non-negative page coordinates); manually resized boxes (`layout.classifiers[id].w / h`, effective size = max(natural size, manual width / height)) are written at their final effective width and height; the page size includes manual nodes.
- **Seven relations**: draw.io's official UML 2.5 line styles, arrowheads and diamonds — inheritance `endArrow=block;endFill=0`; realization adds `dashed=1`; aggregation `startArrow=diamondThin;startFill=0`; composition `startFill=1`; dependency `endArrow=open;dashed=1`; association and directed association have no arrowhead at the source / on association at all; the directed association is a solid line with an open arrowhead at the target: `startArrow=none;endArrow=open;endFill=0;endSize=10` (no `dashed`). Unobstructed relations are straight lines; obstructed ones are `orthogonalEdgeStyle` polylines (2 intermediate waypoints + pinned ports). Edges live at the root level and may cross packages.
- **Association class**: a relation with an association class (`relations[].associationClassId`) additionally exports a free-endpoint dashed edge `rel-assoc-{edgeId}` (`edgeStyle=none;rounded=0;html=1;startArrow=none;endArrow=none;dashed=1;dashPattern=6 4;strokeColor=#475569;strokeWidth=1.5`; `sourcePoint` is the midpoint anchor on the relation line, `targetPoint` the nearest landing point on the association-class box; no `value` / `source` / `target`); the original relation edge is unchanged and the page size includes the association class.
- **Relation labels and multiplicities**: relation edge cells carry an empty `value`; a non-empty label is its own text vertex (`rel-label-*`), and each non-empty multiplicity is its own text vertex (`rel-mf-*` / `rel-mt-*`), placed at the same boxes as the preview (multiplicities hug the endpoints without covering class boxes or labels).
- Opens and keeps editing in draw.io desktop, diagrams.net web or the VS Code Draw.io extension.

## Data and privacy

- **Multi-project storage** (`data/storage/petal/ddd-drawio/`): a workspace index `index.json` (`schemaVersion: 4`, `rev`, `activeProjectId`, `projects[]` with `{ id, name, createdAt }`; `name` mirrors `model.name` for the list while the project file is authoritative) + a rolling backup `index.bak.json` (when `index.json` is unreadable it is restored from the backup, rewritten and a notice is shown at the top of the panel) + one file per project `projects/<projectId>.json` (`{ schemaVersion: 4, rev, updatedAt, model }`). Each project has its own `rev`: before writing, the on-disk `rev` of that project is re-read and a newer one means another window saved in between (last write wins, with a conflict notice); index writes are always read-modify-write merges, so projects created / renamed in another window are preserved. Files travel with workspace sync and backups; the plugin makes no network requests and uploads nothing.
- **Legacy single-model migration**: on first open after upgrading, a legacy `model.json` (v2 / v3 or a bare model) becomes the first project `prj-legacy` (original name kept, empty stays empty; content, `layout`, `rev` and `updatedAt` preserved); `model.json` is kept read-only as a backup and never rewritten; migration is idempotent and a failed write leaves the in-memory model usable — retrying completes it without creating a duplicate project; when both `index.json` and `index.bak.json` are corrupt and `model.json` exists, `prj-legacy` is rebuilt from it (other `projects/*.json` files are not deleted).
- **Model fields**: the existing `Model` structure is unchanged; 0.2.0 adds the optional `relations[].associationClassId` (association-class node id; omitted when unset / no association class) and the optional `layout.classifiers[id].w / h` (manual class / interface width / height, rounded and clamped to [1, 100000]; the effective minimum is the natural content size; absent = natural size). `layout.packages[id]` still holds manual package position / size overrides; `layout.classifiers[id]` `x / y` are relative to the owning package's effective frame inside a package and world coordinates (before normalization, may be negative) when unassigned, integers within ±100000; `layout` is present only when `packages` or `classifiers` is non-empty. Older `schemaVersion: 2 / 3` project files are read as-is and saved back as v4 (an old v3 `model.json` upgrades through the migration path).
- **Compatibility**: directed associations and association classes are only recognised by 0.2.0+ — an older 0.1.x build opening a project that uses these fields ignores the association-class dashed connector and degrades directed associations to plain associations (the relation itself is unaffected).
- Exported files are written through the system Save As dialog to the folder you pick; the export contains only the model data and fixed wording.
- **Legacy DDD data**: if the workspace still holds a model from the old DDD version (`schemaVersion: 1`, or containing `contexts / aggregates / relationships / domainServices` keys), loading neither crashes nor auto-converts — an empty legacy model is silently reset to an empty UML model; a non-empty one is first backed up to `model.v1.backup.json` in the same folder, then the plugin starts with an empty project and shows a notice at the top of the panel.

## Screenshots

Modeling panel: the top-bar Project [name ▾] field renames the current project directly and ▾ opens the project list; model structure tree on the left, live preview in the middle, property form on the right; the ＋ link handle only appears on hover.

![Modeling panel](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.2.0/images/panel-class-diagram.png)

Multiple projects: click ▾ to open the project list (✓ current + highlighted, inline ✎ rename / ⧉ copy / ✕ delete, ＋ New project at the bottom); new and copied projects switch immediately with the name field focused.

![Project list](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.2.0/images/panel-project-switcher.png)

Editing on the canvas: drag the 8 handles of a selected class / interface box to resize it; double-click a name or package tab to rename it, double-click an attribute / method section to add a row; double-click blank space to create a class / interface / package.

![Direct canvas editing](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.2.0/images/panel-canvas-edit.png)

## Development

```bash
pnpm install
pnpm test     # unit tests (incl. 8 goldens: sample-zh / sample-en / special-chars / nested / boundary-empty / overrides / node-overrides / directed-association)
pnpm check    # type check + svelte-check
pnpm build    # produces dist/ and package.zip
```

Regenerate the goldens with `UPDATE_GOLDEN=1 pnpm test tests/model/drawio/classGolden.test.ts`. `.gitattributes` marks `*.drawio` as `-text` so line-ending conversion cannot break byte-for-byte comparisons. The 8th golden `directed-association.drawio` covers both the directed-association style and the association-class `rel-assoc-{edgeId}` free-endpoint dashed edge.

## WeChat support

If this plugin helps you, you can scan the QR code to support the author.

![WeChat reward QR](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.2.0/images/wechat-reward.png)

## License

GPL-3.0-only
