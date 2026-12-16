/**
 * Tiny one-shot event bus connecting the "导出 Draw.io (.drawio)" command
 * (registered in index.ts) with the mounted ModelPanel: the command opens or
 * focuses the panel tab and requests the export dialog. When the tab is not
 * mounted yet, the request stays pending until the panel consumes it.
 */

type Listener = () => void;

const listeners = new Set<Listener>();
let pending = false;

/** Requests the export dialog; wakes an already mounted panel or leaves a pending request. */
export function requestExport(): void {
    pending = true;
    for (const listener of Array.from(listeners)) {
        listener();
    }
}

/** Subscribes to export requests; returns the unsubscribe function. */
export function subscribeExportRequest(listener: Listener): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

/** Returns true once for a pending request (clears it). */
export function consumeExportRequest(): boolean {
    const value = pending;
    pending = false;
    return value;
}

/** Test helper: drops pending requests and listeners. */
export function resetExportBus(): void {
    pending = false;
    listeners.clear();
}
