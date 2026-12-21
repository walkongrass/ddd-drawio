/**
 * Runtime stub for the `siyuan` specifier in tests.
 *
 * The published package only ships type declarations, so Vite cannot resolve
 * a runtime `import ... from "siyuan"`. `vitest.config.ts` aliases the
 * specifier here so modules importing kernel UI helpers can load; the tests
 * themselves replace these functions with `vi.mock`.
 */
export function showMessage(..._args: unknown[]): void {
    // no-op
}

export function confirm(..._args: unknown[]): void {
    // no-op
}

export function openTab(..._args: unknown[]): void {
    // no-op
}

export function getFrontend(): "desktop" | "desktop-window" | "mobile" | "browser-desktop" | "browser-mobile" {
    return "desktop";
}

export function saveExportFile(..._args: unknown[]): Promise<unknown> {
    return Promise.resolve();
}

export function fetchSyncPost(_url: string, _data?: unknown): Promise<unknown> {
    return Promise.resolve({ code: 0, msg: "", data: null });
}
