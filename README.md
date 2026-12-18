# UML-DDD

Version 0.5.0 · Requires SiYuan 3.8.3 or later (desktop / browser desktop)

A lightweight UML class diagram modeler for SiYuan with multiple projects and one-way export to a single-page Draw.io (`.drawio`) file that you can keep editing in draw.io / diagrams.net.

> **Install**: open **Settings → Marketplace → Plugins** in SiYuan, search for "UML-DDD" and install; alternatively get `package.zip` from the GitHub repository (from a release page, or clone the repo and run `pnpm install && pnpm build`), then choose one of:
> - **Install local package**: open **Settings → Marketplace → Downloaded** (on first use of the marketplace, click "Trust" to accept the third-party plugin disclaimer), click **Install local package** in the toolbar and pick `package.zip` (or drag the `.zip` into that area), then enable "UML-DDD" when prompted. Update the same way by installing a newer `package.zip` over the old one.
> - **Manual install**: unzip `package.zip` into `<workspace>/data/plugins/ddd-drawio/` (the folder must contain `plugin.json`, `index.js`, `index.css`, `i18n/`), restart SiYuan, then enable (and trust) the plugin under **Settings → Marketplace → Downloaded**.
>
> **Opening the panel**: after enabling the plugin, click the "UML-DDD" icon on the right of the top bar to open the modeling panel. You can also open the command palette (Alt+Shift+P, Option+Shift+P on macOS) and run "Open UML-DDD panel" or "Export Draw.io (.drawio)" (which opens the panel and the export dialog directly). The panel opens as its own tab; opening it again focuses the existing tab. The class-diagram workspace is ready immediately — there is no diagram-type switcher.

## New in 0.5.0

- **Keyboard delete**: select a class / interface / package / relation / note and press Delete or Backspace (the Mac keyboard delete key) — classes / interfaces / packages / relations open the same confirmation dialog as the right-panel delete button (with cascade counts), notes are deleted directly and the selection returns to their target; never triggered in input fields, inline editors, dialogs, menus or during a drag, and modified presses (Shift / Ctrl / ⌘ / Alt) are ignored.
- **Hide the side panes**: the canvas toolbar buttons **◧ Left** / **◨ Right** hide / show the left model tree and the right property form independently (a hidden pane's button is highlighted and reads **◧ Show left** / **◨ Show right**; press it again to restore); zoom, scroll position, selection and content are kept; pure view state, never persisted (refresh / switch / create / copy / delete project shows both panes again); the buttons are hidden in canvas fullscreen and exiting fullscreen restores the previous pane state.
- **Overlap avoidance**: all shapes (except notes) never overlap and keep a gap ≥ 8px — on drag release the dragged frame moves to the nearest free spot, on resize release the pressed frame yields, and longer names / added members / new elements / re-parenting avoid overlaps the same way; opening an older project with overlapping shapes avoids them on open and saves the result; the result is written back as ordinary manual positions (**Reset layout** clears them and the .drawio export follows).

## New in 0.4.0

- **Canvas fullscreen**: click **⤢ Fullscreen** at the right end of the canvas toolbar (or press Alt+Shift+F) to collapse the top bar, model tree, right form and canvas hints so the canvas fills the whole panel; zoom, scroll position and selection are kept, and **Exit fullscreen** / Esc / Alt+Shift+F returns to the normal view; the fullscreen toolbar also offers an optional **⛶ System fullscreen** (browser Fullscreen API).
- **Easier ＋ handle**: it appears after hovering a node box or its hot zone for ~90ms and stays for a 400ms grace after leaving; the visible circle is 8.5px and the clickable hot zone is 24px across, screen-constant at 50% / 75% zoom; with a node selected the ＋ hot zone wins over the resize handles, and note labels / dashed lines stay on top.
- **Free relation route dragging**: press and drag a relation line on the canvas to move the pressed segment wherever you want — a straight line becomes a Z-shaped polyline, an automatic detour does not jump on the first drag, the first / last segment inserts a waypoint on the box side before translating, and a middle segment moves as a whole; a dragged relation shows waypoint handles when selected — drag one to fine-tune, double-click to delete it (deleting down to 0 restores the automatic route); the relation form on the right shows a manual-route row with a **Reset route** button, and **Reset layout** also clears manual routes; dragging follows the pointer 1:1, and Esc / pointer cancel / a zoom change cancels without saving; the .drawio export carries the manual waypoints (at most 32 per relation).

## New in 0.3.0

- **Notes on relations, classes, interfaces and packages**: a note is a purple rounded sticky label on the canvas, linked to its target by a purple dashed line and placed automatically (up to 100 notes per project, 200 characters each).
- **Add, edit and move**: select a target and click **+ Add note** at the bottom of its form on the right (input saves as you type); double-click a label (or press F2 with the note selected) to edit it in place; drag a label to keep a manual position — **Reset layout** restores automatic placement.
- **Delete with the target**: deleting a class / interface / package / relation also deletes its notes (the confirmation dialog states how many).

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

## Screenshots

Modeling panel: the top-bar Project [name ▾] field renames the current project directly and ▾ opens the project list; model structure tree on the left, live preview in the middle, property form on the right; the canvas toolbar now carries the ◧ Left / ◨ Right pane toggles; note labels sit on the canvas linked to their targets by purple dashed lines.

![Modeling panel](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.5.0/images/panel-class-diagram.png)

Keyboard delete: select a class / interface / package / relation and press Delete or Backspace to open the same confirmation dialog as the right-panel delete button (with cascade counts); notes are deleted directly without confirmation and the selection returns to their target.

![Keyboard delete](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.5.0/images/panel-keyboard-delete.png)

Hide the side panes: click ◧ Left / ◨ Right in the canvas toolbar to collapse the left model tree / right property form and widen the canvas; a hidden pane's button is highlighted and reads ◧ Show left / ◨ Show right — press it again to restore; the state is not persisted, and the buttons are hidden in fullscreen with the previous pane state restored on exit.

![Hide the side panes](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.5.0/images/panel-pane-hide.png)

Overlap avoidance: drag a class / interface box or a package onto another shape and release — the dragged shape moves to the nearest free spot (gap ≥ 8px), the manual position is written back and a toast reports the avoidance; resizing, content growth and opening an old project avoid overlaps the same way, and Reset layout clears them.

![Overlap avoidance](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.5.0/images/panel-avoid.png)

Canvas fullscreen: click ⤢ Fullscreen at the right end of the toolbar (or press Alt+Shift+F) — the top bar / tree / form collapse into a narrow toolbar row plus the full-bleed canvas; exit via Exit fullscreen, Esc or Alt+Shift+F; the toolbar also has an optional ⛶ System fullscreen button.

![Canvas fullscreen](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.5.0/images/panel-fullscreen.png)

＋ handle: it appears after the pointer rests on a node box or the handle hot zone for ~90ms and stays for a 400ms grace after leaving; the clickable hot zone is 24px across and screen-constant across zoom levels, and with a node selected it wins over the resize handles.

![＋ handle](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.5.0/images/panel-link-handle.png)

Relation route dragging: press and drag a relation line to reroute it; a dragged relation shows waypoint handles when selected (drag to fine-tune or double-click to delete), and the relation form on the right shows the manual-route row with a Reset route button.

![Relation route dragging](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.5.0/images/panel-route-drag.png)

Notes: select a note label on the canvas (blue outline) to open it in the right panel — its target, the note text (saves as you type) and Delete note; click ＋ Add note at the bottom of a target's form to create one, double-click a label (or press F2) to edit it, drag a label to move it.

![Notes](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.5.0/images/panel-notes.png)

Multiple projects: click ▾ to open the project list (✓ current + highlighted, inline ✎ rename / ⧉ copy / ✕ delete, ＋ New project at the bottom); new and copied projects switch immediately with the name field focused.

![Project list](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.5.0/images/panel-project-switcher.png)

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

![WeChat reward QR](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.5.0/images/wechat-reward.png)

## License

GPL-3.0-only
