/**
 * Cross-environment save helper for the exported `.drawio` file (technical
 * plan v1.5 §4.5, reusing the daily-todo-kanban saveFile.ts pattern).
 *
 * - Electron desktop (main channel): a Blob + hidden `<a download>` click; the
 *   Electron download handler opens the native Save As dialog with the file
 *   name prefilled.
 * - Desktop browser: `showSaveFilePicker` when available (a deliberate cancel
 *   surfaces as AbortError → "cancelled"); otherwise / on other failures the
 *   anchor download is the fallback.
 */

export type SaveResult = "saved" | "cancelled";

interface SaveFilePickerOptions {
    suggestedName: string;
    types: Array<{
        description: string;
        accept: Record<string, string[]>;
    }>;
}

interface WritableFileStream {
    write(data: Blob): Promise<void>;
    close(): Promise<void>;
}

interface FileSystemFileHandle {
    createWritable(): Promise<WritableFileStream>;
}

export interface WindowWithSavePicker extends Window {
    showSaveFilePicker?: (options: SaveFilePickerOptions) => Promise<FileSystemFileHandle>;
}

export interface SaveBlobOptions {
    mimeType: string;
    extension: string;
    description?: string;
}

export function isElectron(): boolean {
    return typeof navigator !== "undefined" && /electron/i.test(navigator.userAgent);
}

/** Triggers the anchor-download path (Electron opens its native Save As dialog). */
export function triggerDownload(fileName: string, blob: Blob): void {
    const url = URL.createObjectURL(blob);
    try {
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = fileName;
        anchor.style.display = "none";
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
    } finally {
        // Revoke on the next tick so the click has consumed the URL.
        setTimeout(() => URL.revokeObjectURL(url), 0);
    }
}

export interface SaveDeps {
    isElectron?: () => boolean;
    /** undefined → read from window; null → treat as unavailable (tests). */
    picker?: WindowWithSavePicker["showSaveFilePicker"] | null;
    triggerDownload?: (fileName: string, blob: Blob) => void;
}

/**
 * Saves a Blob through the picker or the anchor fallback.
 *
 * Returns "cancelled" only when the browser picker was deliberately
 * cancelled (AbortError); in Electron the anchor click returns "saved" as soon
 * as the native Save As dialog has been requested.
 */
export async function saveBlobFile(
    fileName: string,
    blob: Blob,
    options: SaveBlobOptions,
    deps: SaveDeps = {}
): Promise<SaveResult> {
    const electron = (deps.isElectron ?? isElectron)();
    const windowWithPicker = window as WindowWithSavePicker;
    const picker = deps.picker !== undefined ? deps.picker : windowWithPicker.showSaveFilePicker;
    const download = deps.triggerDownload ?? triggerDownload;

    if (!electron && typeof picker === "function") {
        try {
            const handle = await picker.call(windowWithPicker, {
                suggestedName: fileName,
                types: [
                    {
                        description: options.description ?? options.mimeType,
                        // The picker wants a bare MIME type; the Blob keeps parameters such as `;charset=utf-8`.
                        accept: {
                            [options.mimeType.split(";")[0].trim()]: [options.extension]
                        }
                    }
                ]
            });
            const writable = await handle.createWritable();
            await writable.write(blob);
            await writable.close();
            return "saved";
        } catch (error) {
            // A deliberate cancel must not silently download instead. Any
            // other failure (permission, unsupported handle) falls through.
            if ((error as { name?: string } | null)?.name === "AbortError") {
                return "cancelled";
            }
        }
    }
    download(fileName, blob);
    return "saved";
}

export interface ClipboardWriter {
    writeText(text: string): Promise<void>;
}

export interface CopyDeps {
    clipboard?: ClipboardWriter | null;
    execCopy?: (text: string) => boolean;
}

function execCopyFallback(text: string): boolean {
    try {
        const textarea = document.createElement("textarea");
        textarea.value = text;
        textarea.setAttribute("readonly", "true");
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        document.body.appendChild(textarea);
        textarea.select();
        const ok = typeof document.execCommand === "function" ? document.execCommand("copy") : false;
        textarea.remove();
        return ok;
    } catch {
        return false;
    }
}

/**
 * Copies text to the clipboard for the "copy XML" fallback: tries the async
 * Clipboard API first, then the legacy execCommand("copy") path.
 */
export async function copyTextToClipboard(text: string, deps: CopyDeps = {}): Promise<boolean> {
    const clipboard =
        deps.clipboard !== undefined
            ? deps.clipboard
            : typeof navigator !== "undefined" && navigator.clipboard
              ? navigator.clipboard
              : null;
    if (clipboard && typeof clipboard.writeText === "function") {
        try {
            await clipboard.writeText(text);
            return true;
        } catch {
            // Permission denied or insecure context: fall through to the legacy path.
        }
    }
    const exec = deps.execCopy ?? execCopyFallback;
    try {
        return exec(text);
    } catch {
        return false;
    }
}
