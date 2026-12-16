# DDD Drawio

Requires SiYuan 3.8.3 or later (desktop / browser desktop)

Model bounded contexts and domain models (aggregates, entities, value objects, domain events, domain services, repositories, aggregate references) inside SiYuan with a live preview, then export them in one click as a Draw.io (`.drawio`) file of up to two pages that you can keep editing in draw.io / diagrams.net.

> Install (before the plugin is listed in the SiYuan marketplace): get `package.zip` from the GitHub repository (download it from Releases, or clone the repo and run `pnpm install && pnpm build`), then choose one of:
> - **Local package**: open **Settings → Marketplace → Downloaded** (on first use, click **Trust** to accept the third-party plugin notice), click **Install local package** in the toolbar and pick `package.zip` (or drop the `.zip` onto that area), then enable **DDD Drawio** when prompted. To update, use the same entry with the new `package.zip`.
> - **Manual install**: unzip `package.zip` into `<workspace>/data/plugins/ddd-drawio/` (the folder should contain `plugin.json`, `index.js`, `index.css`, `i18n/`), restart SiYuan, then enable (and trust) the plugin in **Settings → Marketplace → Downloaded**.
>
> Once listed in the SiYuan marketplace: **Settings → Marketplace → Plugins**, search for **DDD Drawio**, install and enable it.
>
> **Open it**: after enabling, click the **DDD Modeling** icon at the right end of the top bar; or search **Open DDD Modeling panel** in the command palette (Alt+Shift+P; Option+Shift+P on macOS), or search **Export Draw.io (.drawio)** to open the panel and bring up the export dialog directly. The panel opens as its own tab; opening it again focuses the existing tab.

## Core features

- **Context map view**: maintain bounded contexts (display name, English code name, type: Core Domain / Supporting / Generic, responsibility notes, owning team) and relationships between them (8 patterns: Partnership, Shared Kernel (SK), Customer/Supplier (C/S), Conformist (CF), Anticorruption Layer (ACL), Open Host Service (OHS), Published Language (PL), Separate Ways; directional patterns distinguish downstream and upstream). Contexts and relationships can be added, edited, duplicated, reordered and deleted; every delete asks for confirmation first, and deleting a context or aggregate lists what will be removed along with it; relationships with the same context at both ends or duplicate relationships are blocked with a red bar and never drawn.
- **Domain model view**: per current context, maintain aggregates (aggregate roots) with their entities, value objects, domain events, repository (0 or 1 per aggregate) and invariants; domain services can tick the aggregates they use; aggregate references live within one context and can carry a field label. Aggregates, members, events, repositories, services and references can all be added, edited, duplicated, reordered and deleted.
- **Live preview**: the centre pane shares the exact layout and drawing with the export and updates as you type, add, remove, reorder or switch views; the context map and domain model in the preview are what you get in the exported file. Click a node to select the matching item in the tree and form.
- **Quick entry for attributes / methods**: aggregates, entities and value objects come with two list editors, **Attributes** and **Methods**: press Enter in the quick-entry box to keep adding rows without losing focus, paste multiple lines to add them in one go, press Enter inside a row to insert one below, press Backspace on an empty row to remove it, reorder with ↑ ↓, delete with ✕, and edit any row in place; entries over 80 characters only get a soft hint and are never truncated. Attributes and methods are stored in the model only and are not drawn in the exported diagram.
- **Drag to link**: hover a linkable node to reveal the ＋ handle; dragging shows a ghost dashed line (valid targets highlighted in blue, invalid ones in red). In the context map view, drag from A to B to create a relationship (drag out = downstream / consumer, drop in = upstream / supplier; the last pattern used is remembered, Customer/Supplier (C/S) first). In the domain model view, drag from aggregate to aggregate to create a reference, or between a service and an aggregate to add that aggregate to the service's uses (domain events do not take part in linking). On drop, a popover lets you pick any of the 8 patterns (applied immediately), swap the two ends with ⇄, type a relationship note or field label, undo this link, or close with Done; duplicate or invalid links are not created and explain why; dropping on blank space cancels with a hint.
- **Validation and feedback**: names are required and length-limited (model name ≤ 60, other names ≤ 40, etc.). Hard errors (same context at both ends, duplicate relationship between a pair of contexts, references or service uses across contexts, an aggregate referencing itself, etc.) are marked with a red bar in the form and block the export, which then navigates to the first offending item. Soft issues (isolated contexts, aggregates without members, duplicate names, more than 30 contexts, etc.) only warn and never block. Actions report results with toasts.
- **Autosave**: every change is saved to the SiYuan workspace automatically (600 ms debounce) and the top bar shows “Saving…” → “Saved HH:mm”; edits are also flushed when the window loses focus, the tab goes to the background or the window closes. There is no manual save button.
- **Export .drawio**: the top bar **Export .drawio** button opens the export dialog with a page summary (Context Map + Domain Model and the element counts on each page), an **Include legend** checkbox (on by default), the final file name (auto-sanitised from the model name), the save method and a persistent one-way / overwrite note. Click **Export** to open the system **Save As** dialog with the file name prefilled; you choose the folder and confirm any overwrite. On success a toast names the exported file and page count; cancelling Save As is not an error, leaves the model untouched and you can export again. If generation or saving fails, the reason is shown and you can **Retry** or **Copy XML** and paste it into a `.drawio` file yourself. With no contexts the export button is disabled with a tooltip; with contexts but an empty domain model page only one page is exported and the dialog says so.
- **Bilingual and theming**: UI text and exported diagram text (page names, pattern labels, types, member tags, legend, edge labels) follow the SiYuan interface language (Chinese / English), while user input is emitted verbatim; the panel and preview use SiYuan theme variables and stay readable in light and dark themes; dialogs close with Esc and buttons are keyboard focusable and operable.

## One-way export (important)

Every export **regenerates the whole `.drawio` file from the current model**: layout and coordinates are computed deterministically, so exporting the same model twice yields identical content apart from the `modified` timestamp. Manual edits you make to an exported file in draw.io / diagrams.net are **not written back** to the SiYuan model; exporting again lays the diagram out afresh, and the system **Save As** dialog asks you before overwriting. To keep manual edits, save under a different file name.

Stored in the model but **not drawn** in the exported diagram: attributes and methods of aggregates / entities / value objects, aggregate descriptions, and notes on contexts and relationships. What does appear: context names / code names / types, aggregate and member names and kinds, invariants, repositories, domain events, domain services, aggregate references, relationship patterns and notes, and reference field labels.

## About the exported file

- Uncompressed XML with at most 2 `<diagram>` elements inside `<mxfile>`: **Context Map** (page 1) and **Domain Model** (page 2; contexts with aggregates / domain services / references appear there, and when nothing qualifies only page 1 is exported).
- Page 1: context cards with type colours and type capsules; the 8 patterns each have their own line style, colour and arrow (direction arrows point from downstream to upstream); edge labels are “pattern label + optional second line note”; an 8-item legend and a direction footnote sit at the bottom (can be turned off with **Include legend**).
- Page 2: each context with content gets one container (type-coloured border + name + code name + type capsule); aggregate cards show entity / value object member rows, invariants and a repository row; domain events are hexagons with dashed “emits” edges, domain services have a dashed “uses” edge, and aggregate references are dashed edges labelled “Reference · field”; a legend strip sits at the bottom (can be turned off with **Include legend**).
- Opens and stays editable in draw.io desktop, diagrams.net in the browser, or the VS Code Draw.io extension: both pages switch correctly, nodes can be dragged and text edited.

## Data and privacy

- The model is stored at `data/storage/petal/ddd-drawio/model.json` inside your SiYuan workspace and travels with workspace sync and backups; the plugin makes no network requests and uploads nothing.
- Exported files are written to the local folder you pick in the system **Save As** dialog, and contain only model data and fixed captions.

## Screenshots

Context map view: model tree on the left, live preview in the middle (identical to the export), property form on the right.

![Context map view](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@main/images/panel-context-map.png)

Domain model view: browse aggregates, members, events, services and references per context; quick entry for attributes and methods on the right.

![Domain model view](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@main/images/panel-domain-model.png)

Export dialog: page summary, include legend, final file name and save method.

![Export dialog](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@main/images/export-dialog.png)

Export result (the sample model opened in diagrams.net): page 1 Context Map, page 2 Domain Model.

![Exported page 1: Context Map](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@main/images/drawio-page-1.png)

![Exported page 2: Domain Model](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@main/images/drawio-page-2.png)

## Known limitations

- Supports SiYuan desktop (Windows / Linux / macOS) and browser desktop; the mobile app is not supported.
- One-way export: model → `.drawio`; importing a `.drawio` back into the model is not supported.
- Fixed maximum of 2 pages: all contexts with content are drawn on the single page-2 diagram (wrapping rows when wider than 1300), not split into one page per context.
- Attributes, methods and notes are not drawn; styles come from built-in rules and the 8 relationship patterns, with no custom colours or spacing.

## Development

```bash
pnpm install
pnpm test
pnpm check
pnpm build
```

Build output goes to `dist/`, and an installable `package.zip` is produced as well.

## License

Released under **GPL-3.0-only**; see [LICENSE](LICENSE). Free to use, modify and distribute; derivative works must also be licensed under GPL-3.0.
