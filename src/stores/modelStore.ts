import { writable, type Readable } from "svelte/store";
import type { Model, ModelFile } from "@/model/ddd/types";
import {
    createEmptyModelFile,
    loadModelFile,
    nextModelFile,
    parseImportedModelJson,
    saveModelFile,
    serializeModelFile,
    type LoadResult,
    type PluginLike,
    type TimeoutOptions
} from "@/model/storage";

/** Autosave debounce: edits settle for 600ms before writing model.json. */
export const SAVE_DEBOUNCE_MS = 600;

export interface ModelState {
    file: ModelFile;
    loaded: boolean;
    dirty: boolean;
    saving: boolean;
    /** ISO timestamp of the last successful save ("" when never saved). */
    savedAt: string;
    /** Last load/save error message ("" when healthy). */
    error: string;
    /** Warning from loading (e.g. a corrupted file was reset to empty). */
    loadWarning: string;
    /** Set when a save detected a newer rev on disk (last-write-wins applied). */
    conflict: string;
}

export interface ModelStoreOptions extends TimeoutOptions {
    debounceMs?: number;
    now?: () => Date;
}

export interface ModelStore {
    subscribe: Readable<ModelState>["subscribe"];
    getState(): ModelState;
    /** Loads model.json; never throws (failures land in state.error). */
    load(): Promise<LoadResult | null>;
    /** Clones the model, applies the mutator, marks dirty and schedules a save. */
    update(mutator: (draft: Model) => void): void;
    /** Replaces the whole model (e.g. load sample) and schedules a save. */
    replaceModel(model: Model): void;
    /** Cancels the pending debounce timer and writes now (serialized). */
    flush(): Promise<boolean>;
    /** Imports a JSON backup: replaces the model and saves immediately. */
    importJson(text: string): Promise<boolean>;
    /** Serializes the current file as a JSON backup. */
    exportJson(): string;
    /** Clears pending timers (call flush() first when unloading). */
    dispose(): void;
}

function initialState(): ModelState {
    return {
        file: createEmptyModelFile(),
        loaded: false,
        dirty: false,
        saving: false,
        savedAt: "",
        error: "",
        loadWarning: "",
        conflict: ""
    };
}

function cloneModel(model: Model): Model {
    return structuredClone(model);
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

/**
 * Shared model state with debounced autosave (technical plan §3.2):
 * - every edit schedules a save 600ms later; flush() writes immediately
 *   (window blur / tab switch / unload call it);
 * - saves are serialized and never overlap;
 * - before writing, the on-disk rev is read: a newer rev on disk means another
 *   window saved in between (last-write-wins, surfaced through state.conflict);
 * - failed writes keep the model dirty and expose the error for the UI.
 */
export function createModelStore(plugin: PluginLike, options: ModelStoreOptions = {}): ModelStore {
    const debounceMs = options.debounceMs ?? SAVE_DEBOUNCE_MS;
    const timeoutOptions: TimeoutOptions = options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs };
    const now = options.now ?? (() => new Date());

    const store = writable<ModelState>(initialState());
    let state = initialState();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let revision = 0;
    let saveChain: Promise<boolean> = Promise.resolve(true);

    const publish = (next: ModelState): void => {
        state = next;
        store.set(state);
    };

    const cancelTimer = (): void => {
        if (timer !== null) {
            clearTimeout(timer);
            timer = null;
        }
    };

    const schedule = (): void => {
        cancelTimer();
        timer = setTimeout(() => {
            timer = null;
            void enqueueSave();
        }, debounceMs);
    };

    const enqueueSave = (): Promise<boolean> => {
        const next = saveChain.then(saveOnce, saveOnce);
        saveChain = next;
        return next;
    };

    const saveOnce = async (): Promise<boolean> => {
        if (!state.dirty) {
            return true;
        }
        const snapshotRevision = revision;
        const snapshotModel = state.file.model;

        // Conflict check (best effort): a newer rev on disk means another
        // window saved after our last read; last-write-wins with a notice.
        let diskRev: number | null = null;
        try {
            const disk = await loadModelFile(plugin, timeoutOptions);
            if (disk.status === "loaded") {
                diskRev = disk.file.rev;
            }
        } catch {
            // An unreadable disk must not block saving this window's edits.
        }
        const conflict = diskRev !== null && diskRev > state.file.rev;
        const conflictMessage = conflict
            ? "模型已被其他窗口修改，已以本窗口内容覆盖；如非预期请重新加载"
            : "";

        const nextFile = nextModelFile(state.file, snapshotModel, now(), diskRev ?? state.file.rev);
        publish({ ...state, saving: true, error: "" });

        try {
            await saveModelFile(plugin, nextFile, timeoutOptions);
            const stillDirty = revision !== snapshotRevision;
            const latestModel = state.file.model;
            publish({
                ...state,
                file: { ...nextFile, model: latestModel },
                saving: false,
                dirty: stillDirty,
                savedAt: nextFile.updatedAt,
                error: "",
                conflict: conflictMessage
            });
            if (stillDirty) {
                schedule();
            }
            return true;
        } catch (error) {
            publish({ ...state, saving: false, error: errorMessage(error) });
            return false;
        }
    };

    return {
        subscribe: store.subscribe,

        getState(): ModelState {
            return state;
        },

        async load(): Promise<LoadResult | null> {
            cancelTimer();
            try {
                const result = await loadModelFile(plugin, timeoutOptions);
                publish({
                    ...state,
                    file: result.file,
                    loaded: true,
                    dirty: false,
                    saving: false,
                    savedAt: result.file.updatedAt,
                    error: "",
                    loadWarning: result.warning ?? "",
                    conflict: ""
                });
                return result;
            } catch (error) {
                publish({
                    ...state,
                    file: createEmptyModelFile(),
                    loaded: true,
                    dirty: false,
                    saving: false,
                    savedAt: "",
                    error: errorMessage(error),
                    loadWarning: "",
                    conflict: ""
                });
                return null;
            }
        },

        update(mutator: (draft: Model) => void): void {
            const draft = cloneModel(state.file.model);
            mutator(draft);
            revision += 1;
            publish({ ...state, file: { ...state.file, model: draft }, dirty: true, error: "" });
            schedule();
        },

        replaceModel(model: Model): void {
            const draft = cloneModel(model);
            revision += 1;
            publish({ ...state, file: { ...state.file, model: draft }, dirty: true, error: "" });
            schedule();
        },

        flush(): Promise<boolean> {
            cancelTimer();
            return enqueueSave();
        },

        async importJson(text: string): Promise<boolean> {
            let imported: ModelFile;
            try {
                imported = parseImportedModelJson(text);
            } catch (error) {
                publish({ ...state, error: errorMessage(error) });
                return false;
            }
            cancelTimer();
            revision += 1;
            publish({
                ...state,
                file: { ...state.file, model: imported.model },
                dirty: true,
                error: "",
                loadWarning: "",
                conflict: ""
            });
            return enqueueSave();
        },

        exportJson(): string {
            return serializeModelFile(state.file);
        },

        dispose(): void {
            cancelTimer();
        }
    };
}
