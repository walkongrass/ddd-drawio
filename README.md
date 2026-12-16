# UML Class Diagram (ddd-drawio)

Requires SiYuan 3.8.3 or later (desktop / browser desktop)

Model UML class diagrams in SiYuan the lightweight, Astah-like way: just **packages (nestable) / classes / interfaces**, **attributes / methods** as free-text lines with light parsing, and the **six most-used class-diagram relations**; edit on the right, see it in the preview, and export a single-page Draw.io (`.drawio`) class diagram in one click — one-way, ready to keep editing in draw.io / diagrams.net.

> Install (before the plugin is listed on the SiYuan bazaar): get `package.zip` from the GitHub repository (from a release page, or clone the repo and run `pnpm install && pnpm build`), then choose one of:
> - **Install local package**: open **Settings → Marketplace → Downloaded** (on first use of the marketplace, click "Trust" to accept the third-party plugin disclaimer), click **Install local package** in the toolbar and pick `package.zip` (or drag the `.zip` into that area), then enable "UML Class Diagram" when prompted. Update the same way by installing a newer `package.zip` over the old one.
> - **Manual install**: unzip `package.zip` into `<workspace>/data/plugins/ddd-drawio/` (the folder must contain `plugin.json`, `index.js`, `index.css`, `i18n/`), restart SiYuan, then enable (and trust) the plugin under **Settings → Marketplace → Downloaded**.
>
> Once listed in the SiYuan bazaar: **Settings → Marketplace → Plugins**, search for "UML Class Diagram" and install.
>
> **Opening the panel**: after enabling the plugin, click the "UML Class Diagram" icon on the right of the top bar to open the modeling panel. You can also open the command palette (Alt+Shift+P, Option+Shift+P on macOS) and run "Open UML Class Diagram Panel" or "Export Draw.io (.drawio)" (which opens the panel and the export dialog directly). The panel opens as its own tab; opening it again focuses the existing tab.

## Core features

- **Three-pane modeling panel**: **Model structure** tree on the left (packages / classes / interfaces with counts and legend), **Live preview** in the middle (shares the exact layout and drawing with the export), property forms on the right. The top bar holds the brand, diagram-type switch, model name (also the export file name), save status, "Notes & scope" (the dialog title is "Notes & confirmed scope"), "Load sample" and "Export .drawio".
- **Packages, classes, interfaces**: packages nest (`+ Package`, or `+ Subpackage` in the package form) and are moved with the "Parent package / Package" dropdown; classes have an "Abstract class (italic name)" checkbox; interfaces always show the `«interface»` two-line header. Names are required and length-limited (model name ≤ 60, package / class / interface names ≤ 40); clearing one shows a red bar in the form. Duplicate creates a "… copy"; deleting asks for confirmation and lists the subpackages / classes / interfaces / relations that will be removed with it.
- **Attributes / methods (one free-text line each, light parsing)**: classes and interfaces both have Attributes and Methods list editors — a quick-add input where Enter keeps focus for the next line (`+` does the same), multi-line paste adds in bulk (merging the existing prefix into the first line, ignoring blank lines), every row edits in place, Enter inside a row inserts a blank line below, Backspace on an empty row deletes it, ↑ ↓ reorder and ✕ deletes. Parsing rules: a leading `+ - # ~` sets visibility; `{static}` underlines the row, `{abstract}` italicizes it (case-insensitive, anywhere in the line; when both appear, italic wins) and the markers are not shown; `name: Type = default` and `method(params): ReturnType` display as typed — no strict syntax. The original text is stored and shown; wide content widens the class box (152–340), preview truncates with "…", export clips without wrapping.
- **Six class-diagram relations**: Inheritance (solid + hollow triangle), Realization (dashed + hollow triangle), Association (solid), Aggregation (solid + hollow diamond), Composition (solid + filled diamond), Dependency (dashed + open arrow). Direction convention: inheritance / realization point at the parent class / interface; aggregation / composition go from whole to part; dependency points at the depended-on element. Endpoint rules: inheritance only class→class; realization only class→interface; aggregation / composition only class→class; association / dependency between any classes or interfaces. Duplicate (same kind, same direction), self-links and invalid endpoint types are rejected with a reason; changing an endpoint so the current kind is no longer allowed switches it to Association with a notice. The relation form edits kind (only kinds allowed for the current endpoints are listed), source, target, label (≤ 40, blank label not shown) and source / target multiplicity.
- **Drag to link**: press and drag on any node past 5px to start; a dashed ghost line runs from the node center to the pointer (primary color when valid, red when not), and a valid drop target gets a blue `lnk-ok` halo, an invalid one a red `lnk-bad` halo. Releasing on a valid target creates a default Association (dragged node → drop target) and selects the new relation; dropping on empty space, an invalid or duplicate target shows a toast. Canvas drag is disabled while a dialog is open.
- **Multiplicity (dropdown + free text)**: source and target multiplicity are comboboxes — click the input or the ▾ button to open the presets `(none)`, `1`, `0..1`, `0..*`, `1..*`, `*` with short explanations; picking one writes it and fills the input. You can also type any value (e.g. `2..5`, `n`); when the typed value is not a preset, a "Current custom value ✓" row appears at the end of the list. Supports ↑ ↓ / Enter / Esc / Tab, closes on outside click, only one list open at a time, `maxlength=10`, and ARIA combobox / listbox semantics.
- **Live preview and automatic layout**: deterministic auto layout (class box 152–340 wide, class header 30 / interface header 44, row height 18, empty-compartment band 14; packages are sized bottom-up, subpackages centered in rows, direct classes in a single column; top level laid out in rows with a 28px page margin). Relations are straight lines by default and switch to orthogonal obstacle-avoiding polylines when another box is in the way. Clicking a node, relation line or package frame in the preview selects it in the tree and opens its form; clicking empty canvas returns to the model info.
- **Validation and feedback**: hard errors (empty model / package / class / interface name, empty model, invalid or self relation endpoint, disallowed endpoint type, duplicate relation, over-long label / multiplicity) block the export and jump to the offending object; other results appear as toasts.
- **Auto-save**: every change is saved to the SiYuan workspace automatically (~0.6 s debounce); the top bar shows "Saving… / Saved HH:mm". It also flushes on window blur, backgrounding and before closing. A failed save keeps the unsaved state and offers Retry.
- **Export .drawio**: the "Export .drawio" top-bar button runs the validation gate first, then opens the export dialog — single-page summary "Class Diagram" with counts (packages / classes / interfaces / attributes / methods / relations), final file name (sanitized from the model name and length-limited), page size, save method and the always-visible one-way notice. "Export" opens the system Save As dialog prefilled with the `.drawio` file name; you choose the folder and whether to overwrite. Cancelling Save As is not an error, leaves the model untouched and lets you export again; on failure the dialog stays open with Retry and Copy XML so you can paste and save the `.drawio` yourself.
- **Diagram-type switch and roadmap**: top-bar segmented control `Class diagram (current) | Activity · coming soon | Sequence · coming soon`. Activity and Sequence open a placeholder page (purpose, sketch, planned capabilities, "Back to class diagram"); placeholders cannot be modeled or exported, and switching back to the class diagram preserves the model, selection and preview. **This release implements the class diagram only**; the other two entries are reserved for later versions.
- **Bilingual and theme-aware**: UI text and exported diagram text (page name, `«interface»`, unnamed placeholders) follow the SiYuan UI language (Chinese / English); user input is emitted as typed. The panel uses SiYuan theme variables and is readable in light and dark themes; the preview canvas keeps a fixed light "paper" matching the export. Dialogs close on Esc; controls are keyboard-focusable and operable.

## One-way export (important)

Every export **regenerates the whole `.drawio` file from the current model**: layout and coordinates are computed deterministically, so exporting the same model twice yields byte-identical files except for the `modified` timestamp. Manual edits you make in draw.io / diagrams.net are **never written back** to the SiYuan model; exporting again re-runs the layout and asks you in the system Save As dialog whether to overwrite. To keep manual edits, save under a different file name.

The export contains: package names; class / interface names; the abstract-class marker; every attribute / method line (with visibility symbol and static / abstract styling); relation line styles; relation labels; source / target multiplicities. The raw member text in the model (including `{static}` / `{abstract}` markers) is kept as typed — the markers are only hidden in the drawing.

## About the exported file

- Uncompressed XML with a single page `<diagram id="class-diagram">` (named "类图" in the Chinese UI / "Class Diagram" in the English UI); `agent="siyuan-uml-class-diagram"`, text-diff friendly.
- **Packages**: transparent dashed container with a `«package» name` tab at the top-left; nestable (child packages / class boxes have `parent` pointing at their package and relative coordinates).
- **Classes / interfaces**: native draw.io `swimlane` boxes with three compartments (name / attributes / methods); interfaces get the two-line `«interface»` header, abstract class names are italic; `{static}` members are underlined and `{abstract}` members italic; an empty compartment keeps a thin band; every member row is its own child cell, so it can be edited in place in draw.io and moves with its box.
- **Six relations**: draw.io's official UML 2.5 line styles, arrowheads and diamonds (inheritance `endArrow=block;endFill=0`; realization adds `dashed=1`; aggregation `startArrow=diamondThin;startFill=0`; composition `startFill=1`; dependency `endArrow=open;dashed=1`; association has no arrowheads). Unobstructed relations are straight lines; obstructed ones are `orthogonalEdgeStyle` polylines (2 intermediate waypoints + pinned ports). Edges live at the root level and may cross packages.
- **Multiplicity**: each non-empty value is its own text vertex (`rel-mf-*` / `rel-mt-*`) placed as in the preview.
- Opens and keeps editing in draw.io desktop, diagrams.net web or the VS Code Draw.io extension.

## Data and privacy

- The model is stored in the current SiYuan workspace at `data/storage/petal/ddd-drawio/model.json` (`schemaVersion: 2`) and travels with workspace sync and backups. The plugin makes no network requests and uploads nothing.
- Exported files are written through the system Save As dialog to the folder you pick; the export contains only the model data and fixed wording.
- **Legacy DDD data**: if the workspace still holds a model from the old DDD version (`schemaVersion: 1`, or containing `contexts / aggregates / relationships / domainServices` keys), loading neither crashes nor auto-converts — an empty legacy model is silently reset to an empty UML model; a non-empty one is first backed up to `model.v1.backup.json` in the same folder, then the plugin starts with an empty UML model and shows a notice at the top of the panel.

## Screenshots

The modeling panel (sample model "E-Commerce Order System"): model tree on the left, live preview in the middle (same layout as the export), property form on the right.

![Modeling panel](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@main/images/panel-class-diagram.png)

Class form: name, package, abstract checkbox, attributes / methods list editors (Enter to add continuously, in-place edit, ↑ ↓ / ✕) and relation chips.

![Class form](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@main/images/panel-class-form.png)

Relation form: kind, source / target, label, and source / target multiplicity with presets dropdown and free-text input.

![Relation form and multiplicity](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@main/images/panel-relation-multiplicity.png)

Export dialog: single-page summary, file name, page size, save method and the one-way notice.

![Export dialog](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@main/images/export-dialog.png)

Reserved entries: the Activity / Sequence placeholder page (coming soon; cannot be modeled or exported).

![Activity placeholder page](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@main/images/panel-activity-placeholder.png)

Exported result (opened in diagrams.net): the sample model on the left; on the right, a layout sample with 3-level nested packages, an empty package, top-level classes and all six relation kinds.

![Exported class diagram](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@main/images/drawio-class-diagram.png)

![Nesting and six relations](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@main/images/drawio-nested.png)

## Known limitations (not in this release)

- No write-back / two-way sync and no import of existing `.drawio` files; no free-form canvas positions or remembered coordinates (auto layout; fine-tune in draw.io after exporting).
- Class diagram only: Activity and Sequence are reserved entries with a placeholder page; no modeling, layout or export for them.
- One model per workspace, export is always one page; no undo / redo stack, collaboration, version history, comments or template library.
- No structured member-field editing (separate visibility / name / type / default inputs), no parameter-level editing, no generics syntax checks — one free-text line per member, stored and shown as typed.
- Interface-extends-interface is not supported in this release (inheritance is class→class only); aggregation / composition / realization involve classes only; packages are grouping containers and do not take part in relations; inheritance / realization cycles are not checked.
- No drag-to-move or sibling reordering in the tree (use the dropdown); no legend, header/footer, title or watermark; no zoom / pan buttons on the canvas (scroll instead).
- No PNG / SVG / PDF image export (only `.drawio`; use draw.io to export images); no mobile app in the first release.

## Development

```bash
pnpm install
pnpm test     # unit tests (incl. 5 goldens: sample-zh / sample-en / special-chars / nested / boundary-empty)
pnpm check    # type check + svelte-check
pnpm build    # produces dist/ and package.zip
```

Regenerate the goldens with `UPDATE_GOLDEN=1 pnpm test tests/model/drawio/classGolden.test.ts`. `.gitattributes` marks `*.drawio` as `-text` so line-ending conversion cannot break byte-for-byte comparisons.

## License

GPL-3.0-only
