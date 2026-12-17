# UML-DDD

Version 0.1.0 · Requires SiYuan 3.8.3 or later (desktop / browser desktop)

UML-DDD is a lightweight UML class diagram modeler for SiYuan: **packages (nestable; drag to move, resize with 8 handles, reset layout) / classes / interfaces**, **attributes / methods** as free-text lines with light parsing, and the **six most-used class-diagram relations** with labels and endpoint multiplicities. Edit on the right, drag a **class / interface box itself anywhere you like** (it follows the pointer in real time, stays where you drop it and is saved; dropping inside or outside a package changes its package), zoom the canvas from 25% to 400%, and export a single-page Draw.io (`.drawio`) class diagram in one click — one-way, ready to keep editing in draw.io / diagrams.net.

> **Install**: open **Settings → Marketplace → Plugins** in SiYuan, search for "UML-DDD" and install; alternatively get `package.zip` from the GitHub repository (from a release page, or clone the repo and run `pnpm install && pnpm build`), then choose one of:
> - **Install local package**: open **Settings → Marketplace → Downloaded** (on first use of the marketplace, click "Trust" to accept the third-party plugin disclaimer), click **Install local package** in the toolbar and pick `package.zip` (or drag the `.zip` into that area), then enable "UML-DDD" when prompted. Update the same way by installing a newer `package.zip` over the old one.
> - **Manual install**: unzip `package.zip` into `<workspace>/data/plugins/ddd-drawio/` (the folder must contain `plugin.json`, `index.js`, `index.css`, `i18n/`), restart SiYuan, then enable (and trust) the plugin under **Settings → Marketplace → Downloaded**.
>
> **Opening the panel**: after enabling the plugin, click the "UML-DDD" icon on the right of the top bar to open the modeling panel. You can also open the command palette (Alt+Shift+P, Option+Shift+P on macOS) and run "Open UML-DDD panel" or "Export Draw.io (.drawio)" (which opens the panel and the export dialog directly). The panel opens as its own tab; opening it again focuses the existing tab. The class-diagram workspace is ready immediately — there is no diagram-type switcher.

## Core features

- **Three-pane modeling panel**: **Model structure** tree on the left (packages / classes / interfaces with counts and legend), **Live preview** in the middle (shares the exact layout and drawing with the export), property forms on the right. The top bar holds the brand, model name (also the export file name), save status, "Notes & scope" (the dialog title is "Notes & confirmed scope"), "Load sample" and "Export .drawio". Above the preview, the caption shows the live diagram size ("Live preview · Class diagram (same layout as the exported .drawio)") next to the canvas toolbar: **− / zoom percentage (click to return to 100%) / ＋ / Fit to window / Reset layout**.
- **Packages, classes, interfaces**: packages nest (`+ Package`, or `+ Subpackage` in the package form) and are moved with the "Parent package / Package" dropdown; classes have an "Abstract class (italic name)" checkbox; interfaces always show the `«interface»` two-line header. Names are required and length-limited (model name ≤ 60, package / class / interface names ≤ 40); clearing one shows a red bar in the form. Duplicate creates a "… copy"; deleting asks for confirmation and lists the subpackages / classes / interfaces / relations that will be removed with it.
- **Attributes / methods (one free-text line each, light parsing)**: classes and interfaces both have Attributes and Methods list editors — a quick-add input where Enter keeps focus for the next line (`+` does the same), multi-line paste adds in bulk (merging the existing prefix into the first line, ignoring blank lines), every row edits in place, Enter inside a row inserts a blank line below, Backspace on an empty row deletes it, ↑ ↓ reorder and ✕ deletes. Parsing rules: a leading `+ - # ~` sets visibility; `{static}` underlines the row, `{abstract}` italicizes it (case-insensitive, anywhere in the line; when both appear, italic wins) and the markers are not shown; `name: Type = default` and `method(params): ReturnType` display as typed — no strict syntax. The original text is stored and shown; wide content widens the class box (152–340), preview truncates with "…", export clips without wrapping.
- **Six class-diagram relations**: Inheritance (solid + hollow triangle), Realization (dashed + hollow triangle), Association (solid), Aggregation (solid + hollow diamond), Composition (solid + filled diamond), Dependency (dashed + open arrow). Direction convention: inheritance / realization point at the parent class / interface; aggregation / composition go from whole to part; dependency points at the depended-on element. Endpoint rules: inheritance only class→class; realization only class→interface; aggregation / composition only class→class; association / dependency between any classes or interfaces. Duplicate (same kind, same direction), self-links and invalid endpoint types are rejected with a reason; changing an endpoint so the current kind is no longer allowed switches it to Association with a notice. The relation form edits kind (only kinds allowed for the current endpoints are listed), source, target, label (≤ 40, blank label not shown) and source / target multiplicity.
- **Multiplicity and relation labels**: source and target multiplicities hug the relation line near its endpoints (4px along the edge and 4px off it; 8px back from arrowheads / diamonds), with the two ends of a straight edge placed on opposite sides; when the default spot would cover a class box, a label or another multiplicity, fixed candidates flip or move outward until they fit. Relation labels are drawn at the edge midpoint and exported as independent text vertices (`rel-label-*`); multiplicity text is also exported as independent vertices (`rel-mf-*` / `rel-mt-*`), so relation edge cells keep an empty `value` and nothing overlaps.
- **Live preview and automatic layout**: deterministic auto layout (class box 152–340 wide, class header 30 / interface header 44, row height 18, empty-compartment band 14; packages are sized bottom-up, subpackages centered in rows, direct classes in a single column; top level laid out in rows with a 28px page margin). Relations are straight lines by default and switch to orthogonal obstacle-avoiding polylines when another box is in the way. Clicking a node, relation line or package frame in the preview selects it in the tree and opens its form; clicking empty canvas returns to the model info.
- **Canvas zoom (view only, 25%–400%)**: the toolbar offers − / percentage / ＋ (presets 25 / 50 / 75 / 100 / 125 / 150 / 200 / 300 / 400%; buttons disable at the limits), and clicking the percentage returns to 100%. Ctrl/⌘ + mouse wheel zooms in / out ×/÷ 1.1 per notch (rounded to 5%) anchored at the pointer; Ctrl/⌘ + `=` / `-` / `0` also zoom in / out / reset. "Fit to window" only shrinks (never enlarges), floors to 1% and reports the result with a toast. Zoom affects the preview only: it is not saved to the model and never changes the exported layout or page size; pointer interactions (select, link, drag a node, drag / resize a package) all account for the current zoom. Zoom shortcuts are ignored while a dialog is open.
- **Drag to link and free positioning of class / interface boxes**:
    - **Link**: press and drag the **＋ handle on the right edge of a node** past 5px to start; a dashed ghost line runs from the node to the pointer (primary color when valid, red when not), and a valid drop target gets a blue `lnk-ok` halo, an invalid one a red `lnk-bad` halo. Releasing on a valid target creates a default Association (dragged node → drop target) and selects the new relation; dropping on empty space, an invalid or duplicate target shows a toast.
    - **Free drag (node body)**: press and drag the **body of a class / interface box** past 5px — the box itself **follows the pointer 1:1 in real time** (pointer delta ÷ zoom), while relations, labels and multiplicities recompute live. While dragging, the layout is a full-scene frozen frame: every other package frame (nested included), every other node and the minimum page size stay at their drag-start snapshot (no reflow, no normalization); moving right / down grows the page to fit, moving left / up may leave the page and is drawn over adjacent panes (overflow visible). A movement under 5px only selects the node; Esc / pointercancel cancels and restores it. Canvas drags are disabled while a dialog is open.
    - **Drop target and chip**: the innermost package containing the pointer wins (a class box inside a package hits that package too, empty space inside a package counts; the innermost nested package wins); outside every package → outside (unassigned). The chip follows the dragged box's top-right corner: **other package** → "Move into 「Package」" (blue) with the target package highlighted `drop-ok`; **current package** → "Move inside 「Package」" (blue, no highlight); **outside (was inside a package)** → "Move outside packages" (amber); **outside (was unassigned)** → "Move freely outside packages" (gray).
    - **Release commits ownership + manual position in one write**: dropping inside **another package** sets `packageId = target` and writes `layout.classifiers[id] = { x, y }` relative to the target package's effective frame, clamped inside it (`x ∈ [16, pkgW−16−nodeW]`, `y ∈ [34, pkgH−16−nodeH]`), with the toast "Moved 「name」 into 「pkg」 (dropped here, position saved)"; inside the **current package** keeps ownership and only updates the override ("Moved 「name」 (position saved and exported; 「Reset layout」 restores the auto layout)"); **outside every package (was inside one)** sets `packageId = null` and writes **root-level world coordinates** (page coordinates − shift, may be negative; on release the whole diagram is normalized, the page grows, and the scroll container is compensated once by the shift × zoom) with the toast "Moved 「name」 outside packages (unassigned, dropped here, position saved)"; dragging an already-unassigned node outside updates its root-level position with the "Moved …" toast. The "Package" dropdown, tree, preview and export stay in sync.
    - **Manual nodes and the automatic layout**: a node with `layout.classifiers[id]` is manual and floats out of the automatic flow (it does not occupy a slot in the automatic column or inside a package). **After release the dragged node stays exactly where it was dropped, while the other automatic nodes in the same package, the original package's natural size and other automatic root packages re-pack compactly (no slot reserved, no avoidance; manual nodes may overlap other elements) — this is the automatic layout, not a position jump.** Moving / resizing a package keeps its manual nodes at the same relative coordinates (they move with it); a package's natural size includes its manual nodes (the 8 handles cannot shrink it to clip them; nested packages grow step by step); root-level unassigned manual nodes can be dragged past the left / top page edge (release normalizes the diagram, grows the page and keeps every exported coordinate non-negative).
    - **Cleanup rules**: changing "Package" in the form clears that node's manual position (back to the auto layout of the new package / root level); deleting a node removes its override; deleting a package (with descendants) removes the overrides of all nodes inside it; changing a package's parent keeps its nodes' relative overrides (they move with the package); duplicating a node gives the copy no override; "Reset layout" clears every manual package and class / interface position at once (ownership is unchanged).
- **Package move, resize and Reset layout**:
    - **Move**: drag a package frame (its tab, empty interior or border — class boxes sitting on top take priority) by at least 5px. While dragging, the layout is a frozen frame: the dragged package follows the pointer 1:1 (÷ zoom) and may be drawn outside the page and over adjacent panes; other top-level packages and the page do not reflow or shrink. Release commits `layout.packages[id] = { x, y }` (keeping any previously set `w` / `h`), reflows the remaining automatic packages, expands the page if needed, and re-normalizes the whole diagram into non-negative page coordinates when a root package went past the left / top edge (the scroll position is compensated once by the shift × zoom). A click under 5px only selects the package. Nested packages stay clamped inside their parent; a root package's x / y is otherwise unrestricted (within ±100000).
    - **Resize**: select a package to reveal 8 handles (nw / n / ne / e / se / s / sw / w; constant screen size at every zoom). `e` / `s` grow the package, `w` / `n` move the origin while resizing in reverse; the minimum size is the natural content size, so content is never clipped, and the opposite edge stays fixed when you hit the limit. A root package's `w` / `n` handles may extend it past the left / top page edge; nested packages stay inside their parent's effective box (and a manually placed child can enlarge its parent's natural size). Release commits `layout.packages[id] = { x, y, w, h }` with a toast; Esc / pointercancel discards the pending geometry.
    - **Manual overrides**: a package whose override has both `x` and `y` floats out of the automatic flow and is placed at those coordinates (relative to its parent for nested packages); other automatic packages repack compactly without reserving room for it, and its effective size is at least its natural size (the natural size also includes manual nodes inside the package). Overrides are saved in the model and survive reloads; exports use the overridden relative coordinates and page size.
    - **Reset layout**: enabled while the model has **any** manual package or class / interface override. Clicking asks for confirmation ("Reset layout": "All manually adjusted package positions / sizes and class / interface positions will be cleared and the automatic layout restored. Classes, interfaces, relations and text are not affected. Reset?"). Confirming clears both `layout.packages` and `layout.classifiers` at once, restores the automatic layout and shows the "Reset to the automatic layout" toast; cancelling changes nothing.
- **Multiplicity input (dropdown + free text)**: source and target multiplicity are comboboxes — click the input or the ▾ button to open the presets `(none)`, `1`, `0..1`, `0..*`, `1..*`, `*` with short explanations; picking one writes it and fills the input. You can also type any value (e.g. `2..5`, `n`); when the typed value is not a preset, a "Current custom value ✓" row appears at the end of the list. Supports ↑ ↓ / Enter / Esc / Tab, closes on outside click, only one list open at a time, `maxlength=10`, and ARIA combobox / listbox semantics.
- **Validation and feedback**: hard errors (empty model / package / class / interface name, empty model, invalid or self relation endpoint, disallowed endpoint type, duplicate relation, over-long label / multiplicity) block the export and jump to the offending object; other results appear as toasts.
- **Auto-save**: every change is saved to the SiYuan workspace automatically (~0.6 s debounce); the top bar shows "Saving… / Saved HH:mm". It also flushes on window blur, backgrounding and before closing. A failed save keeps the unsaved state and offers Retry.
- **Export .drawio**: the "Export .drawio" top-bar button runs the validation gate first, then opens the export dialog — single-page summary "Class Diagram" with counts (packages / classes / interfaces / attributes / methods / relations), final file name (sanitized from the model name and length-limited), page size (reflecting manual package overrides and manual class / interface positions), save method and the always-visible one-way notice. "Export" opens the system Save As dialog prefilled with the `.drawio` file name; you choose the folder and whether to overwrite. Cancelling Save As is not an error, leaves the model untouched and lets you export again; on failure the dialog stays open with Retry and Copy XML so you can paste and save the `.drawio` yourself.
- **Bilingual and theme-aware**: UI text and exported diagram text (page name, `«interface»`, unnamed-element labels) follow the SiYuan UI language (Chinese / English); user input is emitted as typed. The panel uses SiYuan theme variables and is readable in light and dark themes; the preview canvas keeps a fixed light "paper" matching the export. Dialogs close on Esc; controls are keyboard-focusable and operable.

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

The modeling panel (sample model "E-Commerce Order System"): model tree on the left, live preview in the middle (same layout as the export, with multiplicities hugging the relation endpoints and independent relation labels), property form on the right; the top bar has no diagram-type tabs.

![Modeling panel](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.1.0/images/panel-class-diagram.png)

Class form: name, package, abstract checkbox, attributes / methods list editors (Enter to add continuously, in-place edit, ↑ ↓ / ✕) and relation chips.

![Class form](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.1.0/images/panel-class-form.png)

Relation form: kind, source / target, label, and source / target multiplicity with presets dropdown and free-text input.

![Relation form and multiplicity](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.1.0/images/panel-relation-multiplicity.png)

Canvas zoom at 150%: the toolbar shows − / 150% / ＋ / Fit to window / Reset layout and the preview scrolls at the zoomed size.

![Canvas zoom at 150%](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.1.0/images/panel-zoom.png)

Selecting a package shows 8 resize handles; dragging a package moves it (root packages may even cross the page edge) and release saves the override and shows a toast.

![Package resize handles and move toast](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.1.0/images/panel-package-resize.png)

Dragging a class / interface box body: the box itself follows the pointer in real time (no more dashed outline) with a chip showing where it will land; dragging into another package (or onto a class box inside it) highlights the target package with a blue dashed outline.

![Drag a class into another package](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.1.0/images/panel-node-drag.png)

Dragging inside the current package: ownership is unchanged and only the position moves; the chip reads "Move inside 「Order」" (blue, no highlight) and the node stays at the drop point when released, saving its manual position.

![Move inside the same package](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.1.0/images/panel-node-drag-same.png)

Dropping on blank space outside every package: the chip reads "Move outside packages (unassigned)" (amber) and on release the node becomes unassigned and stays where it was dropped (no longer auto-placed back at the top-left).

![Drop outside packages](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.1.0/images/panel-node-drag-out.png)

The "Reset layout" confirmation dialog: available whenever there is any manual package or class / interface adjustment; confirming clears every manual package position / size and class / interface position at once (ownership unchanged).

![Reset layout confirmation](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.1.0/images/panel-reset-layout.png)

Export dialog: single-page summary, file name, page size, save method and the one-way notice.

![Export dialog](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.1.0/images/export-dialog.png)

Exported result (opened in diagrams.net): the sample model on the left; on the right, a layout sample with 3-level nested packages, an empty package, top-level classes and all six relation kinds.

![Exported class diagram](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.1.0/images/drawio-class-diagram.png)

![Nesting and six relations](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.1.0/images/drawio-nested.png)

## Known limitations (not in this release)

- No write-back / two-way sync and no import of existing `.drawio` files. Only package position / size and class / interface box positions can be overridden manually (`layout.packages` / `layout.classifiers`, cleared at once by "Reset layout"); there is no alignment / grid snapping, guide lines or undo / redo stack; manual items float out of the automatic flow without yielding (they may overlap other elements; drag again or reset to adjust); everything else follows the automatic layout and re-packs compactly after release.
- Class diagram only: no other UML diagram types and no diagram-type switcher.
- One model per workspace, export is always one page; no collaboration, version history, comments or template library.
- No structured member-field editing (separate visibility / name / type / default inputs), no parameter-level editing, no generics syntax checks — one free-text line per member, stored and shown as typed.
- Interface-extends-interface is not supported in this release (inheritance is class→class only); aggregation / composition / realization involve classes only; packages are grouping containers and do not take part in relations; inheritance / realization cycles are not checked.
- No drag-to-move or sibling reordering in the tree (use the dropdown); no legend, header/footer, title or watermark; the canvas zooms (25%–400%, fit to window) and scrolls, but there is no hand-pan tool or minimap.
- No PNG / SVG / PDF image export (only `.drawio`; use draw.io to export images); no mobile app in the first release.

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

![WeChat reward QR](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.1.0/images/wechat-reward.png)

## License

GPL-3.0-only
