# UML-DDD

Version 0.12.0 · Requires SiYuan 3.8.3 or later (desktop / browser desktop)

A lightweight UML modeler for SiYuan — a class diagram, a use case diagram and a sequence diagram in the same project — with multiple projects and export to a multi-page Draw.io (`.drawio`) file that you can keep editing in draw.io / diagrams.net.

> **Install**: open **Settings → Marketplace → Plugins** in SiYuan, search for "UML-DDD" and install; alternatively get `package.zip` from the GitHub repository (from a release page, or clone the repo and run `pnpm install && pnpm build`), then choose one of:
> - **Install local package**: open **Settings → Marketplace → Downloaded** (on first use of the marketplace, click "Trust" to accept the third-party plugin disclaimer), click **Install local package** in the toolbar and pick `package.zip` (or drag the `.zip` into that area), then enable "UML-DDD" when prompted. Update the same way by installing a newer `package.zip` over the old one.
> - **Manual install**: unzip `package.zip` into `<workspace>/data/plugins/ddd-drawio/` (the folder must contain `plugin.json`, `index.js`, `index.css`, `i18n/`), restart SiYuan, then enable (and trust) the plugin under **Settings → Marketplace → Downloaded**.
>
> **Opening the panel**: after enabling the plugin, click the "UML-DDD" icon on the right of the top bar to open the modeling panel. You can also open the command palette (Alt+Shift+P, Option+Shift+P on macOS) and run "Open UML-DDD panel" or "Export Draw.io (.drawio)" (which opens the panel and the export dialog directly). The panel opens as its own tab; opening it again focuses the existing tab. The panel opens on the class diagram; the top bar's Class Diagram | Use Case Diagram | Sequence Diagram tabs switch between the three real diagrams of the same project — one canvas is shown at a time and switching is pure view state (never saved; a refresh returns to the class diagram).

## Screenshots

Modeling panel: the top-bar Project [name ▾] field renames the current project directly and ▾ opens the project list, next to it the Class Diagram | Use Case Diagram | Sequence Diagram view tabs; model structure tree on the left — three fixed category rows (Class Diagram / Use Case Diagram / Sequence Diagram; packages under the class category are indented one level deeper), live preview in the middle, property form on the right; the canvas toolbar carries the ◧ Left / ◨ Right pane toggles; note labels sit on the canvas linked to their targets by purple dashed lines.

![Modeling panel](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.12.0/images/panel-class-diagram.png)

Use case diagram: switch to the Use Case Diagram tab to model a second diagram in the same project — the left tree lists system boundaries (with their use cases), the Actors group and the Unassigned group; the canvas draws actors, system boundaries (sized automatically from their members by default; draggable / resizable with 8 handles since 0.8.0) and use cases, and four relation kinds (Association, Include «include», Extend «extend», Generalization). The right panel shows the use case model info or the actor / use case / system boundary / relation form (here the use case form of "下单" with its relation chips and ＋ New relation). Double-click blank space to create, double-click a name or press F2 to rename in place, drag the hover ＋ handle to link, drag actors / use cases to move or re-parent across boundaries, double-click a use-case-to-use-case relation line to switch its kind, Delete / Backspace to remove with a confirmation, and overlaps are auto-avoided to the nearest free spot (Reset layout clears the active diagram's manual positions only).

![Use case diagram](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.12.0/images/panel-usecase.png)

0.8.0 use case ＋ handles and boundary handling: the ＋ handle of an actor / use case is hidden by default — it appears after the pointer rests on the element box or handle hot zone for ~90ms, stays for a 400ms grace after leaving and fades out over 120ms (a fast pass never flashes it; visible circle 8.5px, transparent hot zone 12px, screen-constant across zoom; touch selection shows it; the drag source stays visible while linking). While linking, the ghost line runs from the element centre to the pointer with a small end dot, and the hovered target gets a blue glow when legal or a red glow when illegal / duplicate / the source itself (the default relation kinds keep the four endpoint mappings). System boundaries can be dragged: press the title band or blank space inside the frame to move the boundary with all its use cases as a whole while every other shape stays put (pinned in the same save); an overlap at the drop spot makes the dragged boundary yield whole-package to the nearest free spot. Selecting a boundary shows 8 direction handles to resize it (minimum = the automatic frame size, upper bound 4000; e / s / se only change the size and leave members in place, w / n / corner handles move the origin with the members), and pressed shapes yield automatically; the frame grows as content grows. Dragging a use case across another boundary highlights the target boundary frame in blue; Reset layout also clears boundary positions / sizes, and deleting a boundary keeps its use cases.

> **Compatibility**: the use case diagram is recognised by 0.7.0 and later only — an older version that opens and saves a project containing a use case diagram drops the use case diagram data (the class diagram is kept), so upgrade before editing. Exporting writes a single `.drawio` file with up to two pages (class diagram + use case diagram); a class-only project still exports the same single page as 0.6.0.
>
> **Compatibility (manual boundary position / size)**: manual boundary positions / sizes are recognised by 0.8.0 and later only — 0.7.0 opens a project that has them fine (boundaries fall back to automatic sizing, everything else is kept), but editing and saving in 0.7.0 drops the boundary manual position / size (everything else is kept); upgrade before editing.

0.9.0 line styles, add-note menus and update notice: select a relation to set its Line style in the right panel — Auto (default: a straight line when clear, an automatic orthogonal detour when blocked), Straight (a forced straight line between the two boxes that may cross other shapes) or Polyline (free bends: drag the relation line to bend it freely — dragging switches it to Polyline; drag or double-click the bend handles, up to 32; switching back to Auto / Straight clears the bend points; Reset route and Reset layout also reset the line style). Add a note from three more places: double-click a class-diagram relation → ＋ Add note at the bottom of the kind picker; double-click blank space inside a package → ＋ Add note in the create menu (attaches to that package); double-click blank space at the top level → ＋ Add note in the create menu, then click the target class / interface / package / relation (Esc cancels). At most 100 notes per project; the entries grey out when full. When the marketplace has a newer version, an update pill appears left of Help in the top bar — click it to save and update (the plugin reloads and notifies once); a failure turns it into Retry update with the reason; there is no notice when up to date or offline, and it is hidden in the full-screen canvas.

> **Compatibility (line styles)**: line styles are recognised only by 0.9.0 and later; saving a project with line styles in 0.8.1 or earlier drops the "Straight" setting (polylines, bend points, layout, notes and other content are kept). Upgrade all devices before editing.

0.12.0 sequence diagram (alongside class and use case diagrams): a third view tab "Sequence Diagram" on the top bar and a third tree category row "Sequence Diagram" (collapsible → each sequence diagram → participants / messages / notes); toolbar "+ Sequence Diagram / + Participant / + Message"; the same project gains an optional `model.sequence` field (schemaVersion stays 4; an empty diagram takes no export page); with no sequence diagram the export is byte-identical to 0.11.0. Form-based modeling + auto layout: enter participants (left to right = array order, ← Left / Right →), messages (top to bottom = array order, ↑ Up / ↓ Down) and notes (top, or after a message) on the right; preview = export layout; the canvas is read-only (click a participant / message (incl. its label plate) / note to edit it on the right; no dragging, no ＋ handles, no double-click create, no context menu, no Shift multi-select); "Reset layout" is disabled in this view. Objects & line styles: participants (rounded header + dashed lifeline); three message kinds: synchronous call (solid + filled triangle), asynchronous call (solid + open arrow), reply (dashed + open arrow); self-calls (sync / async to itself, loop on the right); notes (purple sticky note). Activation bars are derived: a sync / async message opens an activation bar on the receiver; a reply closes the topmost bar opened by the other side on the sender; a self-call draws a single-row bar (18 high); unclosed bars extend to the last message; a reply without a matching activation is ignored; arrow ends snap to the bar edge when an activation covers that row. One-way reference: a participant may reference a class / interface (class diagram) or a use case (use case diagram) — the display name follows renames; standalone participants are always available; the source diagram is never edited, no two-way sync, and deleting the participant never deletes the original; if the referenced object is deleted the reference is cleared and the name snapshot is kept. Multiple diagrams & page order: several sequence diagrams are supported (each exports as its own page named after the diagram); page order is fixed Class Diagram → Use Case Diagram → Sequence Diagram; empty diagrams take no page. Not in v1: combined fragments (alt / opt / loop), free canvas dragging / manual layout, drag-to-reorder, Shift multi-select, context menus; participants have no role / system / external-service kind and do not reference use case diagram actors.

> **Compatibility (sequence diagrams)**: sequence diagrams are recognised only by 0.12.0 and later; 0.11.0 and earlier open such a project and still show the class and use case diagrams, but saving in an older version drops model.sequence (the class / use case diagrams are kept); schemaVersion stays 4.

0.11.0 undo / redo, resize keeps inner shapes, "bounded context" naming and configurable line-style shortcuts: Ctrl+Z undoes one step, Ctrl+Shift+Z or Ctrl+Y redoes (⌘ equivalent on macOS; also shown in the canvas caption bar) — create / delete / batch delete / drag / group drag / resize / right-panel edits / route edits / reset layout / clear / load sample are all undoable, with avoidance and yielding rolling back in one step with the original action (both diagrams share one stack, capped at 50 steps; typing in the same field within 1 second merges into one step and blur ends the merge; focus inside a text field keeps the native text undo; dialogs / menus / drags never trigger it; confirmation dialogs are not replayed, with "Undone / Redone" toasts). Resizing a context (8 direction handles) changes only the frame: the inner classes / interfaces / whole nested subtrees and notes (incl. automatic ones) keep their screen positions, and the shrink lower bound is the bounding box of the inner objects + notes + padding (16 left/right/bottom, 34 top) — no clipping or overflow; automatic members become fixed manual positions from then on (wider frames / renames / new elements no longer re-flow them; 「Reset layout」 restores the automatic layout); the use-case 「system boundary」 keeps its existing behaviour (left / top members follow the frame). The class-diagram UI now says 「bounded context」 everywhere (Bounded Context; default names New bounded context / New nested context / Unassigned / Untitled bounded context; data fields and the canvas / export «package» label are unchanged). Three commands 「Line style: set to automatic / straight / bend」 appear in SiYuan's Settings → Keymaps and the command palette (shown as "UML-DDD: …"), rebindable / clearable / restorable, persisted with SiYuan's config; only 「straight」 defaults to Ctrl/Cmd+L; behaviour is identical to the right-panel select (straight / auto clear manual bend points) and undoable; active only when a class-diagram relation is selected, otherwise a silent no-op.

> **Compatibility (0.11.0)**: no new data fields (schemaVersion stays 4, older versions open files normally); the undo / redo stack lives in memory only and is not persisted (switching · creating · copying · deleting a project and a refresh clear it); resizing fixes a context's formerly-automatic members as manual positions (existing layout fields, displayed the same by older versions); custom shortcuts live in SiYuan's config (keymap.plugin), unrelated to this plugin's project data. Do not rebind the line-style commands to the plugin's built-in shortcuts (Delete / Backspace, F2, Esc, Ctrl+=/-/0, Alt+Shift+F, Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y) to avoid double triggers.

0.10.0 multi-select group move, batch delete and quick create: Shift+click canvas elements (class diagram: class, interface, package, note; use case diagram: actor, use case, system boundary; relations do not take part) to add or remove them from the multi-selection — the canvas caption bar shows "N selected". Drag any selected item (no Shift needed) to move the whole group by the same delta (a package carries its members, a boundary carries its use cases, only once; other dragged items re-assign their package / boundary by centre-hit on the drag-start frames); shapes outside the group stay put, and when the group's landing spot conflicts with another shape the whole group yields to the nearest free spot (up to 40 rings) — if no spot is found everything returns to its previous position with a notice. Esc cancels the drag first, then clears the multi-selection; with ≥ 2 selected the resize handles, ＋ handle and waypoint handles are hidden and F2 is ignored. With ≥ 2 selected, Delete / Backspace opens one confirmation dialog (per-type counts of the selection and the cascade, non-zero only; deleting a system boundary notes that its unselected use cases become unassigned); confirming deletes every selected object and its cascade in one step and clears the selection. In the class diagram drag the ＋ handle onto blank canvas and release → a "Create and link to" menu opens in place (with the inside-package / top-level hint); pick Class or Interface to place the new object at the nearest free spot, create an ASSOCIATION automatically and select the new object (rename it in the right panel). No marquee selection and no undo / redo; no new data fields (schemaVersion stays 4, older versions open the file normally).

Switch a relation's kind by double-clicking the line: double-click any relation line on the canvas to open the Switch relation type picker — it lists only the kinds the two endpoint nodes allow (each with a line-type glyph), highlights and focuses the current kind with ✓, and greys out kinds that already exist with the same direction; pick another kind to switch and see a toast, with the right-panel form synced; only the kind changes — label, multiplicities, manual route, notes and association class are all kept.

![Switch relation kind by double-clicking a relation](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.12.0/images/panel-kind-picker.png)

Model tree collapse / expand: package rows with children and the Unassigned group row show a ▾ / ▸ fold arrow at the start (clicking the arrow never changes the selection); double-click the row or focus it and press ← / → to collapse / expand; leaf rows keep an equal-width placeholder; collapsing only hides descendant rows and is never persisted, and selecting / creating / moving an object inside a collapsed package automatically expands its ancestors (manually collapsing a package that holds the current selection keeps it collapsed).

![Model tree collapse / expand](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.12.0/images/panel-tree-collapse.png)

Keyboard delete: select a class / interface / package / relation and press Delete or Backspace to open the same confirmation dialog as the right-panel delete button (with cascade counts); notes are deleted directly without confirmation and the selection returns to their target.

![Keyboard delete](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.12.0/images/panel-keyboard-delete.png)

Hide the side panes: click ◧ Left / ◨ Right in the canvas toolbar to collapse the left model tree / right property form and widen the canvas; a hidden pane's button is highlighted and reads ◧ Show left / ◨ Show right — press it again to restore; the state is not persisted, and the buttons are hidden in fullscreen with the previous pane state restored on exit.

![Hide the side panes](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.12.0/images/panel-pane-hide.png)

Overlap avoidance: drag a class / interface box or a package onto another shape and release — the dragged shape moves to the nearest free spot (gap ≥ 8px), the manual position is written back and a toast reports the avoidance; resizing, content growth and opening an old project avoid overlaps the same way, and Reset layout clears them. Dragging a package (root or nested, move or resize) keeps every other package / class / interface exactly where it was — no reflow (the other automatic shapes are pinned as manual positions at their drag-start spots; an overlap at the drop spot is still resolved by moving the dragged package, and when a nested drag grows its parent into another shape the dragged nested package yields; later additions or edits that conflict with pinned positions yield the manual side per the avoidance rules; Reset layout restores the automatic layout).

![Overlap avoidance](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.12.0/images/panel-avoid.png)

Canvas fullscreen: click ⤢ Fullscreen at the right end of the toolbar (or press Alt+Shift+F) — the top bar / tree / form collapse into a narrow toolbar row plus the full-bleed canvas; exit via Exit fullscreen, Esc or Alt+Shift+F; the toolbar also has an optional ⛶ System fullscreen button.

![Canvas fullscreen](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.12.0/images/panel-fullscreen.png)

＋ handle: it appears after the pointer rests on a node box or the handle hot zone for ~90ms and stays for a 400ms grace after leaving; the clickable hot zone is 24px across and screen-constant across zoom levels, and with a node selected it wins over the resize handles.

![＋ handle](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.12.0/images/panel-link-handle.png)

Relation route dragging: press and drag a relation line to reroute it; a dragged relation shows waypoint handles when selected (drag to fine-tune or double-click to delete), and the relation form on the right shows the manual-route row with a Reset route button.

![Relation route dragging](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.12.0/images/panel-route-drag.png)

Notes: select a note label on the canvas (blue outline) to open it in the right panel — its target, the note text (saves as you type) and Delete note; click ＋ Add note at the bottom of a target's form to create one, double-click a label (or press F2) to edit it, drag a label to move it.

![Notes](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.12.0/images/panel-notes.png)

Multiple projects: click ▾ to open the project list (✓ current + highlighted, inline ✎ rename / ⧉ copy / ✕ delete, ＋ New project at the bottom); new and copied projects switch immediately with the name field focused.

![Project list](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.12.0/images/panel-project-switcher.png)

## Development

```bash
pnpm install
pnpm build    # produces dist/ and package.zip
```

Tests come in two parts:

```bash
pnpm test     # unit tests (incl. 13 golden export baselines for class / use case diagrams + 2 sequence-diagram goldens, 15 in total)
pnpm check    # type check + svelte-check
```

## WeChat support

If this plugin helps you, you can scan the QR code to support the author.

![WeChat reward QR](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.12.0/images/wechat-reward.png)

## License

GPL-3.0-only
