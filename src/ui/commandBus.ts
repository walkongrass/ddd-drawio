/**
 * Bus connecting the three SiYuan commands「连线样式：设为 自动 / 直线 / 折线」(0.11.0 §24.5,
 * registered in index.ts via `addCommand`) with the mounted ModelPanel(s).
 *
 * Same pattern as the export bus: a mounted panel registers a controller on mount and unregisters
 * on destroy. With several panels open (multiple tabs), the command runs on the panel that was
 * focused last (`notifyUmlPanelFocus` — the panel reports every pointerdown / focusin inside it).
 * Guards live in the panel's controller (`canRunLineStyle`): when the panel is closed, not on the
 * class diagram, has no single relation selected, or a dialog / drag is active, the command is a
 * silent no-op (spec AC-413 / AC-414) — it never opens the panel or steals the key.
 */

export type LineStyleCommandStyle = "auto" | "straight" | "bend";

export interface UmlCommandController {
    /** True when the「连线样式」command can run right now (panel guards, spec §24.5.2). */
    canRunLineStyle(): boolean;
    /** Applies the style to the selected relation (same effect as the right-panel select). */
    setLineStyle(style: LineStyleCommandStyle): boolean;
}

const controllers = new Set<UmlCommandController>();
let lastFocused: UmlCommandController | null = null;

/** Registers a mounted panel's controller; returns the unregister function. */
export function registerUmlCommands(controller: UmlCommandController): () => void {
    controllers.add(controller);
    lastFocused = controller;
    return () => {
        controllers.delete(controller);
        if (lastFocused === controller) {
            lastFocused = null;
        }
    };
}

/** The panel reports focus (pointerdown / focusin inside it); it becomes the command target. */
export function notifyUmlPanelFocus(controller: UmlCommandController): void {
    if (controllers.has(controller)) {
        lastFocused = controller;
    }
}

/** Picks the last-focused controller that is still registered (falls back to any registered one). */
function target(): UmlCommandController | null {
    if (lastFocused && controllers.has(lastFocused)) {
        return lastFocused;
    }
    lastFocused = null;
    for (const controller of controllers) {
        return controller;
    }
    return null;
}

/** True when some mounted panel can run the command right now (command-palette grey-out, AC-414). */
export function canDispatchLineStyle(): boolean {
    const controller = target();
    return controller !== null && controller.canRunLineStyle();
}

/** Runs the「连线样式」command on the last-focused panel; false = silent no-op (nothing ran). */
export function dispatchLineStyleCommand(style: LineStyleCommandStyle): boolean {
    const controller = target();
    if (!controller || !controller.canRunLineStyle()) {
        return false;
    }
    return controller.setLineStyle(style);
}

/** Test helper: drops controllers and the focus memory. */
export function resetUmlCommandBus(): void {
    controllers.clear();
    lastFocused = null;
}
