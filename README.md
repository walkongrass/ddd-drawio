# UML-DDD

Version 0.1.1 · Requires SiYuan 3.8.3 or later (desktop / browser desktop)

A lightweight UML class diagram modeler for SiYuan with one-way export to a single-page Draw.io (`.drawio`) file that you can keep editing in draw.io / diagrams.net.

> **Install**: open **Settings → Marketplace → Plugins** in SiYuan, search for "UML-DDD" and install; alternatively get `package.zip` from the GitHub repository (from a release page, or clone the repo and run `pnpm install && pnpm build`), then choose one of:
> - **Install local package**: open **Settings → Marketplace → Downloaded** (on first use of the marketplace, click "Trust" to accept the third-party plugin disclaimer), click **Install local package** in the toolbar and pick `package.zip` (or drag the `.zip` into that area), then enable "UML-DDD" when prompted. Update the same way by installing a newer `package.zip` over the old one.
> - **Manual install**: unzip `package.zip` into `<workspace>/data/plugins/ddd-drawio/` (the folder must contain `plugin.json`, `index.js`, `index.css`, `i18n/`), restart SiYuan, then enable (and trust) the plugin under **Settings → Marketplace → Downloaded**.
>
> **Opening the panel**: after enabling the plugin, click the "UML-DDD" icon on the right of the top bar to open the modeling panel. You can also open the command palette (Alt+Shift+P, Option+Shift+P on macOS) and run "Open UML-DDD panel" or "Export Draw.io (.drawio)" (which opens the panel and the export dialog directly). The panel opens as its own tab; opening it again focuses the existing tab. The class-diagram workspace is ready immediately — there is no diagram-type switcher.

## One-way export (important)

Every export **regenerates the whole `.drawio` file from the current model**: layout and coordinates are computed deterministically, so exporting the same model twice yields byte-identical files except for the `modified` timestamp. Manual edits you make in draw.io / diagrams.net are **never written back** to the SiYuan model; exporting again re-runs the layout and asks you in the system Save As dialog whether to overwrite. To keep manual edits, save under a different file name.

The export contains: package names, package geometry (including manual position / size overrides); manual class / interface positions; class / interface names; the abstract-class marker; every attribute / method line (with visibility symbol and static / abstract styling); relation line styles; relation labels; source / target multiplicities. The raw member text in the model (including `{static}` / `{abstract}` markers) is kept as typed — the markers are only hidden in the drawing.

## About the exported file

- Uncompressed XML with a single page `<diagram id="class-diagram">` (named "类图" in the Chinese UI / "Class Diagram" in the English UI); `agent="siyuan-uml-class-diagram"`, text-diff friendly.
- **Packages**: transparent dashed container with a `«package» name` tab at the top-left; nestable (child packages / class boxes have `parent` pointing at their package and relative coordinates). Manual moves / resizes are exported as the package's relative geometry and size; a root package dragged past the left / top edge is emitted after the whole diagram is normalized, so every page coordinate stays non-negative and the page grows to fit.
- **Classes / interfaces**: native draw.io `swimlane` boxes with three compartments (name / attributes / methods); interfaces get the two-line `«interface»` header, abstract class names are italic; `{static}` members are underlined and `{abstract}` members italic; an empty compartment keeps a thin band; every member row is its own child cell, so it can be edited in place in draw.io and moves with its box. Manually dragged class / interface boxes keep their `parent` (their package or the root layer) and are exported at their final layout box (relative to the package origin inside a package, root coordinates when unassigned — all non-negative page coordinates); the page size includes manual nodes.
- **Six relations**: draw.io's official UML 2.5 line styles, arrowheads and diamonds (inheritance `endArrow=block;endFill=0`; realization adds `dashed=1`; aggregation `startArrow=diamondThin;startFill=0`; composition `startFill=1`; dependency `endArrow=open;dashed=1`; association has no arrowheads). Unobstructed relations are straight lines; obstructed ones are `orthogonalEdgeStyle` polylines (2 intermediate waypoints + pinned ports). Edges live at the root level and may cross packages.
- **Relation labels and multiplicities**: relation edge cells carry an empty `value`; a non-empty label is its own text vertex (`rel-label-*`), and each non-empty multiplicity is its own text vertex (`rel-mf-*` / `rel-mt-*`), placed at the same boxes as the preview (multiplicities hug the endpoints without covering class boxes or labels).
- Opens and keeps editing in draw.io desktop, diagrams.net web or the VS Code Draw.io extension.

## Data and privacy

- The model is stored in the current SiYuan workspace at `data/storage/petal/ddd-drawio/model.json` with `schemaVersion: 3` (v1.2 added the optional `layout.packages` record holding manual package position / size overrides; v1.3 adds the optional `layout.classifiers[id] = { x, y }` record holding manual class / interface positions — relative to the owning package's effective frame inside a package, world coordinates (before normalization, may be negative) when unassigned, integers within ±100000; `layout` is present only when `packages` or `classifiers` is non-empty; older `schemaVersion: 2` files and old v3 files with `packages` only are read as-is and saved back as v3); the file travels with workspace sync and backups. The plugin makes no network requests and uploads nothing.
- Exported files are written through the system Save As dialog to the folder you pick; the export contains only the model data and fixed wording.
- **Legacy DDD data**: if the workspace still holds a model from the old DDD version (`schemaVersion: 1`, or containing `contexts / aggregates / relationships / domainServices` keys), loading neither crashes nor auto-converts — an empty legacy model is silently reset to an empty UML model; a non-empty one is first backed up to `model.v1.backup.json` in the same folder, then the plugin starts with an empty UML model and shows a notice at the top of the panel.

## Screenshots

Modeling panel: model structure tree on the left, live preview in the middle, property form on the right.

![Modeling panel](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.1.1/images/panel-class-diagram.png)

Drag a class / interface box freely: the target package highlights while dragging over it, and the box stays where you drop it and is saved.

![Drag a class into another package](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.1.1/images/panel-node-drag.png)

Exported result (opened in diagrams.net): a single-page `.drawio` class diagram.

![Exported class diagram](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.1.1/images/drawio-class-diagram.png)

## Development

```bash
pnpm install
pnpm test     # unit tests (incl. 7 goldens: sample-zh / sample-en / special-chars / nested / boundary-empty / overrides / node-overrides)
pnpm check    # type check + svelte-check
pnpm build    # produces dist/ and package.zip
```

Regenerate the goldens with `UPDATE_GOLDEN=1 pnpm test tests/model/drawio/classGolden.test.ts`. `.gitattributes` marks `*.drawio` as `-text` so line-ending conversion cannot break byte-for-byte comparisons.

## WeChat support

If this plugin helps you, you can scan the QR code to support the author.

![WeChat reward QR](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.1.1/images/wechat-reward.png)

## License

GPL-3.0-only
