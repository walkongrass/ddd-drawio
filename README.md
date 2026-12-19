# UML-DDD

Version 0.5.1 · Requires SiYuan 3.8.3 or later (desktop / browser desktop)

A lightweight UML class diagram modeler for SiYuan with multiple projects and one-way export to a single-page Draw.io (`.drawio`) file that you can keep editing in draw.io / diagrams.net.

> **Install**: open **Settings → Marketplace → Plugins** in SiYuan, search for "UML-DDD" and install; alternatively get `package.zip` from the GitHub repository (from a release page, or clone the repo and run `pnpm install && pnpm build`), then choose one of:
> - **Install local package**: open **Settings → Marketplace → Downloaded** (on first use of the marketplace, click "Trust" to accept the third-party plugin disclaimer), click **Install local package** in the toolbar and pick `package.zip` (or drag the `.zip` into that area), then enable "UML-DDD" when prompted. Update the same way by installing a newer `package.zip` over the old one.
> - **Manual install**: unzip `package.zip` into `<workspace>/data/plugins/ddd-drawio/` (the folder must contain `plugin.json`, `index.js`, `index.css`, `i18n/`), restart SiYuan, then enable (and trust) the plugin under **Settings → Marketplace → Downloaded**.
>
> **Opening the panel**: after enabling the plugin, click the "UML-DDD" icon on the right of the top bar to open the modeling panel. You can also open the command palette (Alt+Shift+P, Option+Shift+P on macOS) and run "Open UML-DDD panel" or "Export Draw.io (.drawio)" (which opens the panel and the export dialog directly). The panel opens as its own tab; opening it again focuses the existing tab. The class-diagram workspace is ready immediately — there is no diagram-type switcher.

## One-way export (important)

Every export **regenerates the whole `.drawio` file from the current model**: layout and coordinates are computed deterministically, so exporting the same model twice yields byte-identical files except for the `modified` timestamp. Manual edits you make in draw.io / diagrams.net are **never written back** to the SiYuan model; exporting again re-runs the layout and asks you in the system Save As dialog whether to overwrite. To keep manual edits, save under a different file name.

The export contains: package names, package geometry (including manual position / size overrides); manual class / interface positions and manual sizes; class / interface names; the abstract-class marker; every attribute / method line (with visibility symbol and static / abstract styling); relation line styles; relation labels; source / target multiplicities; the association-class dashed connector. The raw member text in the model (including `{static}` / `{abstract}` markers) is kept as typed — the markers are only hidden in the drawing.

## Screenshots

Modeling panel: the top-bar Project [name ▾] field renames the current project directly and ▾ opens the project list; model structure tree on the left, live preview in the middle, property form on the right; the canvas toolbar now carries the ◧ Left / ◨ Right pane toggles; note labels sit on the canvas linked to their targets by purple dashed lines.

![Modeling panel](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.5.1/images/panel-class-diagram.png)

Keyboard delete: select a class / interface / package / relation and press Delete or Backspace to open the same confirmation dialog as the right-panel delete button (with cascade counts); notes are deleted directly without confirmation and the selection returns to their target.

![Keyboard delete](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.5.1/images/panel-keyboard-delete.png)

Hide the side panes: click ◧ Left / ◨ Right in the canvas toolbar to collapse the left model tree / right property form and widen the canvas; a hidden pane's button is highlighted and reads ◧ Show left / ◨ Show right — press it again to restore; the state is not persisted, and the buttons are hidden in fullscreen with the previous pane state restored on exit.

![Hide the side panes](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.5.1/images/panel-pane-hide.png)

Overlap avoidance: drag a class / interface box or a package onto another shape and release — the dragged shape moves to the nearest free spot (gap ≥ 8px), the manual position is written back and a toast reports the avoidance; resizing, content growth and opening an old project avoid overlaps the same way, and Reset layout clears them.

![Overlap avoidance](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.5.1/images/panel-avoid.png)

Canvas fullscreen: click ⤢ Fullscreen at the right end of the toolbar (or press Alt+Shift+F) — the top bar / tree / form collapse into a narrow toolbar row plus the full-bleed canvas; exit via Exit fullscreen, Esc or Alt+Shift+F; the toolbar also has an optional ⛶ System fullscreen button.

![Canvas fullscreen](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.5.1/images/panel-fullscreen.png)

＋ handle: it appears after the pointer rests on a node box or the handle hot zone for ~90ms and stays for a 400ms grace after leaving; the clickable hot zone is 24px across and screen-constant across zoom levels, and with a node selected it wins over the resize handles.

![＋ handle](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.5.1/images/panel-link-handle.png)

Relation route dragging: press and drag a relation line to reroute it; a dragged relation shows waypoint handles when selected (drag to fine-tune or double-click to delete), and the relation form on the right shows the manual-route row with a Reset route button.

![Relation route dragging](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.5.1/images/panel-route-drag.png)

Notes: select a note label on the canvas (blue outline) to open it in the right panel — its target, the note text (saves as you type) and Delete note; click ＋ Add note at the bottom of a target's form to create one, double-click a label (or press F2) to edit it, drag a label to move it.

![Notes](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.5.1/images/panel-notes.png)

Multiple projects: click ▾ to open the project list (✓ current + highlighted, inline ✎ rename / ⧉ copy / ✕ delete, ＋ New project at the bottom); new and copied projects switch immediately with the name field focused.

![Project list](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.5.1/images/panel-project-switcher.png)

## Development

```bash
pnpm install
pnpm test     # unit tests (incl. 10 goldens: sample-zh / sample-en / special-chars / nested / boundary-empty / overrides / node-overrides / directed-association / notes / manual-route)
pnpm check    # type check + svelte-check
pnpm build    # produces dist/ and package.zip
```

Regenerate the goldens with `UPDATE_GOLDEN=1 pnpm test tests/model/drawio/classGolden.test.ts`. `.gitattributes` marks `*.drawio` as `-text` so line-ending conversion cannot break byte-for-byte comparisons. The 8th golden `directed-association.drawio` covers both the directed-association style and the association-class `rel-assoc-{edgeId}` free-endpoint dashed edge; the 9th golden `notes.drawio` covers note labels and their dashed connectors (class / package / relation notes, a manual note position and page normalization); the 10th golden `manual-route.drawio` covers manual relation routes (fixed ports + waypoints, negative-coordinate normalization, association class and note following the route).

## WeChat support

If this plugin helps you, you can scan the QR code to support the author.

![WeChat reward QR](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.5.1/images/wechat-reward.png)

## License

GPL-3.0-only
