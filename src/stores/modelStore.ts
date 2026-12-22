import { writable, type Readable } from "svelte/store";
import { currentExportLang, t } from "@/i18n";
import { legalizeLoadedModel } from "@/model/drawio/avoidanceLoad";
import { legalizeLoadedUseCase } from "@/model/drawio/useCaseAvoidance";
import { createId } from "@/model/uml/ids";
import {
    PROJECT_NAME_MAX,
    suggestCopyProjectName,
    suggestNewProjectName,
    truncateProjectName
} from "@/model/uml/projectNaming";
import { createEmptyModel, type Model, type ModelFile } from "@/model/uml/types";
import {
    SCHEMA_VERSION,
    createEmptyModelFile,
    loadProjectFile,
    loadWorkspace,
    nextModelFile,
    removeProjectFile,
    saveProjectFile,
    updateIndexFile,
    type PluginLike,
    type ProjectLoadResult,
    type ProjectSummary,
    type TimeoutOptions,
    type WorkspaceIndexFile,
    type WorkspaceLoadResult
} from "@/model/uml/storage";

/** Autosave debounce: edits settle for 600ms before writing the active project file. */
export const SAVE_DEBOUNCE_MS = 600;

/**
 * 0.11.0 §24.2: undo / redo history limits. In-memory only (never persisted, never in the schema):
 * at most 50 snapshots, and typed edits carrying the same coalesce key within 1000ms merge into one
 * step (spec AC-388 / AC-390).
 */
export const HISTORY_LIMIT = 50;
export const COALESCE_MS = 1000;

export interface ModelState {
    /** The active project's file (schema v4). */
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
    /** One-time non-blocking notice from loading (legacy migrated, DDD model backed up). */
    notice: string;
    /** Set when a save detected a newer rev on disk (last-write-wins applied). */
    conflict: string;
    /** Workspace project list in display order (new projects are appended). */
    projects: ProjectSummary[];
    /** Id of the active project (always present in `projects` once loaded). */
    activeProjectId: string;
    /** True while switching / creating / copying / deleting a project (switcher disabled). */
    switching: boolean;
}

export interface ModelStoreOptions extends TimeoutOptions {
    debounceMs?: number;
    now?: () => Date;
}

export interface ProjectOpResult {
    ok: boolean;
    /** Project id the operation created or targeted (when applicable). */
    id?: string;
    error?: string;
}

/**
 * Shared workspace + active-project state with debounced autosave (0.2.0 §10.4 / #40 §4).
 *
 * - Every edit schedules a save 600ms later; flush() writes immediately
 *   (window blur / tab switch / unload call it).
 * - All persistence operations (load, saves, create / copy / switch / rename /
 *   delete) run one at a time on a single queue.
 * - Each project file has its own rev: before writing, the on-disk rev of the
 *   active project is read and a newer rev means another window saved in
 *   between (last-write-wins, surfaced through state.conflict).
 * - The workspace index is always updated read-modify-write, so entries added
 *   or renamed by another window are preserved.
 * - Switching / creating / copying a project first flushes the active project;
 *   a failed save blocks the operation and keeps the existing retry error.
 * - After a successful switch (or create / copy / delete of the active project)
 *   the UI should reset pure view state: clear selection, zoom back to 100%
 *   and scroll the canvas back to the top-left (driven by F6; the store only
 *   swaps `activeProjectId` / `file`).
 */
export interface ModelStore {
    subscribe: Readable<ModelState>["subscribe"];
    getState(): ModelState;
    /** Loads the workspace (index / backup / legacy migration); never throws (failures land in state.error). */
    load(): Promise<WorkspaceLoadResult | null>;
    /**
     * Clones the active model, applies the mutator, marks dirty and schedules a save.
     * 0.11.0 §24.2: the pre-edit model is pushed onto the undo stack (one commit = one step);
     * `opts.coalesce` merges same-key writes within COALESCE_MS into the previous step; a commit
     * without a real change pushes nothing.
     */
    update(mutator: (draft: Model) => void, opts?: { coalesce?: string }): void;
    /** Replaces the active project's model content (load sample / clear; the project name is kept) and schedules a save. Undoable (§24.2.3). */
    replaceModel(model: Model): void;
    /** 0.11.0 §24.2: restores the previous snapshot (one step); false when the stack is empty. */
    undo(): boolean;
    /** 0.11.0 §24.2: re-applies the most recently undone snapshot; false when the stack is empty. */
    redo(): boolean;
    /** 0.11.0 §24.2: closes the open coalesce group (input blur — the next same-key write starts a new step). */
    endCoalesce(): void;
    /** 0.11.0 §24.2: whether an undo step is available. */
    canUndo(): boolean;
    /** 0.11.0 §24.2: whether a redo step is available. */
    canRedo(): boolean;
    /**
     * 0.11.0 §24.2.7: lets the panel attach pure-view snapshot hooks so every history entry also
     * restores the selection before / after its edit (single + multi, both diagrams; the active
     * diagram is never stored — undo / redo does not switch tabs). `null` detaches (unmount).
     */
    setViewHooks(hooks: { get: () => unknown; set: (view: unknown) => void } | null): void;
    /** Cancels the pending debounce timer and writes the active project now (serialized). */
    flush(): Promise<boolean>;
    /** Creates an empty project (default name + numbering), appends it and switches to it. */
    createProject(): Promise<ProjectOpResult>;
    /** Copies a project (model + manual layout, new id), appends it and switches to it. */
    copyProject(sourceId: string): Promise<ProjectOpResult>;
    /** Alias of copyProject (technical plan #40 naming). */
    duplicateProject(sourceId: string): Promise<ProjectOpResult>;
    /** Flushes the active project, then loads and activates `id`. A failed flush blocks the switch. */
    switchProject(id: string): Promise<ProjectOpResult>;
    /** Renames a project (≤ 60 code points; may be empty or duplicated). Active: saved immediately. */
    renameProject(id: string, name: string): Promise<ProjectOpResult>;
    /** Deletes a project (the last one cannot be deleted). Deleting the active one activates its neighbour. */
    deleteProject(id: string): Promise<ProjectOpResult>;
    /**
     * v1.8 §17.9: shape keys (`node:<id>` / `pkg:<id>`) moved when the project activated by the last
     * `load` / `switchProject` / `copyProject` / `deleteProject` was legalised on open; cleared on
     * read. The panel formats the avoidance toast from the current model.
     */
    consumeAvoidMoved(): string[];
    /**
     * v1.8 §17.9 (0.5.0 F7): non-destructive copy of the pending moves above. The panel peeks when it
     * schedules the deferred load-avoidance toast and only consumes once the toast is really shown, so
     * a panel instance torn down before the timer fires (SiYuan restoring the tab at boot) cannot
     * swallow the notice — the next mount still sees the moves pending.
     */
    peekAvoidMoved(): string[];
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
        notice: "",
        conflict: "",
        projects: [],
        activeProjectId: "",
        switching: false
    };
}

function cloneModel(model: Model): Model {
    return structuredClone(model);
}

/** Structural equality for the pure-JSON model graph (AC-389: a commit without a real change is not a step). */
function jsonEqual(a: unknown, b: unknown): boolean {
    if (a === b) {
        return true;
    }
    if (typeof a !== typeof b || a === null || b === null) {
        return false;
    }
    if (Array.isArray(a) || Array.isArray(b)) {
        if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
            return false;
        }
        return a.every((item, index) => jsonEqual(item, b[index]));
    }
    if (typeof a === "object") {
        const ka = Object.keys(a as Record<string, unknown>);
        const kb = Object.keys(b as Record<string, unknown>);
        if (ka.length !== kb.length) {
            return false;
        }
        return ka.every((key) => jsonEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
    }
    return false;
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

export function createModelStore(plugin: PluginLike, options: ModelStoreOptions = {}): ModelStore {
    const debounceMs = options.debounceMs ?? SAVE_DEBOUNCE_MS;
    const timeoutOptions: TimeoutOptions = options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs };
    const now = options.now ?? (() => new Date());

    const store = writable<ModelState>(initialState());
    let state = initialState();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let revision = 0;
    let queue: Promise<unknown> = Promise.resolve();
    /** True when index.json is known to be valid on disk, or has just been written by this store. */
    let indexPersisted = false;
    /** True after a failed load: an untouched workspace must not be persisted by a stray flush. */
    let loadFailed = false;
    /** v1.8 §17.9: moved shape keys of the project opened by the last load / switch / copy / delete-activation. */
    let pendingAvoidMoved: string[] = [];

    /**
     * 0.11.0 §24.2: undo / redo history of the ACTIVE project (in-memory only; cleared by every
     * project-level operation). Each entry snapshots the model BEFORE its edit (`model`), plus the
     * open coalesce group (`key` + `at`), so typed input streams merge into a single step.
     */
    interface HistoryEntry {
        model: Model;
        key?: string;
        at: number;
        /** Pure-view snapshot BEFORE the edit (selection state; panel-injected hooks, §24.2.7). */
        viewBefore?: unknown;
        /** Pure-view snapshot AFTER the edit, captured in a microtask post-publish. */
        viewAfter?: unknown;
    }
    interface RedoEntry {
        model: Model;
        /** Pure-view snapshot of the state to re-apply (the undone edit's after-state). */
        view?: unknown;
    }
    let undoStack: HistoryEntry[] = [];
    /** States to re-apply on redo (the state right after each undone edit), newest last. */
    let redoStack: RedoEntry[] = [];
    /** Panel-injected pure-view hooks (§24.2.7); `null` while no panel is mounted. */
    let viewHooks: { get: () => unknown; set: (view: unknown) => void } | null = null;
    /** Entry awaiting its post-commit `viewAfter` microtask capture (the newest pushed / merged entry). */
    let pendingViewEntry: HistoryEntry | null = null;

    const resetHistory = (): void => {
        undoStack = [];
        redoStack = [];
        pendingViewEntry = null;
    };

    /**
     * Captures the newest entry's post-commit view in a microtask: the panel finishes applying its
     * new selection right after the store update, so the "after" snapshot must wait one tick
     * (§24.2.7). Later merges refresh the same entry, ending on the final typed value's view.
     */
    const queueViewAfterCapture = (): void => {
        queueMicrotask(() => {
            const entry = pendingViewEntry;
            pendingViewEntry = null;
            if (entry && entry === undoStack[undoStack.length - 1]) {
                entry.viewAfter = viewHooks?.get();
            }
        });
    };

    /** Closes the top entry's coalesce group (new key-less write / undo / redo / timeout expiry). */
    const closeTopCoalesce = (): void => {
        const top = undoStack[undoStack.length - 1];
        if (top && top.key !== undefined) {
            top.key = undefined;
        }
    };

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
            void enqueue(saveActive);
        }, debounceMs);
    };

    /** Runs persistence operations strictly one after another; a failed op never breaks the queue. */
    const enqueue = <T>(op: () => Promise<T>): Promise<T> => {
        const next = queue.then(op, op);
        queue = next.then(
            () => undefined,
            () => undefined
        );
        return next;
    };

    /** The in-memory index used as the RMW base when index.json is not on disk yet. */
    const memoryIndex = (): WorkspaceIndexFile => ({
        schemaVersion: SCHEMA_VERSION,
        rev: 0,
        activeProjectId: state.activeProjectId,
        projects: state.projects.map((project) => ({ ...project }))
    });

    const defaultNewProjectName = (): string => t("newProjectName", "未命名工程");
    const copySuffix = (): string => t("copyProjectSuffix", " 副本");
    const notFoundError = (): string => t("projectNotFound", "工程不存在");

    /**
     * v1.8 §17.9: a project opened from storage may contain overlapping manual overrides (0.4.0 and
     * earlier allowed them) — run the default-mode avoidance solver once (no active shape). When
     * nothing conflicts the file is returned untouched (no write, no rev, no toast — idempotent).
     * When shapes moved, the legalised model is written back immediately with rev + 1; if that write
     * fails the legalised model stays in memory marked dirty/error so flush() / retry persists it.
     */
    const legalizeOpenedFile = async (
        projectId: string,
        file: ModelFile
    ): Promise<{ file: ModelFile; moved: string[]; error: string }> => {
        // v1.10 §20.5.3: class diagram solver first, then the independent use case solver (no active
        // shape). When neither moves anything the file is returned untouched (no write, no toast).
        const legal = legalizeLoadedModel(file.model, currentExportLang());
        const legalUseCase = legalizeLoadedUseCase(legal.model);
        const moved = [...legal.moved, ...legalUseCase.moved];
        if (moved.length === 0) {
            return { file, moved: [], error: "" };
        }
        const legalModel = legalUseCase.model;
        const nextFile = nextModelFile(file, legalModel, now(), file.rev);
        try {
            await saveProjectFile(plugin, projectId, nextFile, timeoutOptions);
            return { file: nextFile, moved, error: "" };
        } catch (error) {
            return { file: { ...file, model: legalModel }, moved, error: errorMessage(error) };
        }
    };

    /**
     * Persists the active project (and its index mirror when needed). Runs inside the queue.
     */
    const saveActive = async (): Promise<boolean> => {
        const projectId = state.activeProjectId;
        if (projectId === "") {
            return true;
        }
        if (loadFailed && !state.dirty) {
            return true;
        }
        const activeSummary = state.projects.find((project) => project.id === projectId);
        const currentName = state.file.model.name ?? "";
        const indexInSync = indexPersisted && activeSummary !== undefined && activeSummary.name === currentName;
        if (!state.dirty && indexInSync) {
            return true;
        }
        const snapshotRevision = revision;
        const snapshotModel = state.file.model;
        const snapshotName = currentName;
        const summary: ProjectSummary = activeSummary ?? {
            id: projectId,
            name: snapshotName,
            createdAt: now().toISOString()
        };

        // Conflict check (best effort): a newer rev on disk means another
        // window saved after our last read; last-write-wins with a notice.
        let diskRev: number | null = null;
        try {
            const disk = await loadProjectFile(plugin, projectId, timeoutOptions);
            if (disk.status === "loaded") {
                diskRev = disk.file.rev;
            }
        } catch {
            // An unreadable disk must not block saving this window's edits.
        }
        if (state.activeProjectId !== projectId) {
            return true;
        }
        const conflict = diskRev !== null && diskRev > state.file.rev;
        const conflictMessage = conflict ? "conflict" : "";

        const nextFile = nextModelFile(state.file, snapshotModel, now(), diskRev ?? state.file.rev);
        publish({ ...state, saving: true, error: "" });

        // 1. Project file.
        try {
            await saveProjectFile(plugin, projectId, nextFile, timeoutOptions);
        } catch (error) {
            publish({ ...state, saving: false, error: errorMessage(error) });
            return false;
        }
        if (state.activeProjectId !== projectId) {
            // Defensive: queue serialization makes this unreachable; never clobber another project's state.
            publish({ ...state, saving: false });
            return true;
        }

        // 2. Index mirror (same chain): entry missing, name changed, or index not persisted yet.
        const needsIndexSync = !indexPersisted || activeSummary === undefined || activeSummary.name !== snapshotName;
        if (needsIndexSync) {
            try {
                await updateIndexFile(
                    plugin,
                    (current) => {
                        const entry = current.projects.find((candidate) => candidate.id === projectId);
                        if (entry === undefined) {
                            current.projects.push({ ...summary, name: snapshotName });
                        } else if (entry.name !== snapshotName) {
                            entry.name = snapshotName;
                        }
                        if (!indexPersisted) {
                            current.activeProjectId = projectId;
                        }
                        return current;
                    },
                    indexPersisted ? timeoutOptions : { ...timeoutOptions, fallback: memoryIndex() }
                );
                indexPersisted = true;
            } catch (error) {
                // Project file is written (rev is current); keep dirty so retry completes the index sync.
                publish({
                    ...state,
                    file: { ...nextFile, model: state.file.model },
                    saving: false,
                    dirty: true,
                    savedAt: nextFile.updatedAt,
                    error: errorMessage(error),
                    conflict: conflictMessage
                });
                return false;
            }
        }

        const stillDirty = revision !== snapshotRevision;
        const hasSummary = state.projects.some((project) => project.id === projectId);
        const nextProjects = hasSummary
            ? state.projects.map((project) => (project.id === projectId ? { ...project, name: snapshotName } : project))
            : [...state.projects, { ...summary, name: snapshotName }];
        publish({
            ...state,
            file: { ...nextFile, model: state.file.model },
            saving: false,
            dirty: stillDirty,
            savedAt: nextFile.updatedAt,
            error: "",
            conflict: conflictMessage,
            projects: nextProjects
        });
        if (stillDirty) {
            schedule();
        }
        return true;
    };

    /** Writes a newly created / copied project file and adds it to the index (with rollback on failure). */
    const persistNewProject = async (summary: ProjectSummary, file: ModelFile): Promise<ProjectOpResult> => {
        try {
            await saveProjectFile(plugin, summary.id, file, timeoutOptions);
        } catch (error) {
            publish({ ...state, switching: false });
            return { ok: false, error: errorMessage(error) };
        }
        try {
            await updateIndexFile(
                plugin,
                (current) => {
                    current.projects.push({ ...summary });
                    current.activeProjectId = summary.id;
                    return current;
                },
                indexPersisted ? timeoutOptions : { ...timeoutOptions, fallback: memoryIndex() }
            );
            indexPersisted = true;
        } catch (error) {
            // Roll back the just-written project file (best effort); state stays unchanged.
            await removeProjectFile(plugin, summary.id, timeoutOptions).catch(() => false);
            publish({ ...state, switching: false });
            return { ok: false, error: errorMessage(error) };
        }
        publish({
            ...state,
            file,
            projects: [...state.projects, summary],
            activeProjectId: summary.id,
            dirty: false,
            saving: false,
            savedAt: summary.createdAt,
            error: "",
            loadWarning: "",
            notice: "",
            conflict: "",
            switching: false
        });
        return { ok: true, id: summary.id };
    };

    const copyProject = (sourceId: string): Promise<ProjectOpResult> =>
        enqueue(async () => {
            const sourceInList = state.projects.some((project) => project.id === sourceId);
            if (!sourceInList && sourceId !== state.activeProjectId) {
                return { ok: false, error: notFoundError() };
            }
            cancelTimer();
            publish({ ...state, switching: true });
            const saved = await saveActive();
            if (!saved) {
                publish({ ...state, switching: false });
                return { ok: false, error: state.error };
            }
            let sourceModel: Model;
            if (sourceId === state.activeProjectId) {
                sourceModel = state.file.model;
            } else {
                let loaded: ProjectLoadResult;
                try {
                    loaded = await loadProjectFile(plugin, sourceId, timeoutOptions);
                } catch (error) {
                    publish({ ...state, switching: false });
                    return { ok: false, error: errorMessage(error) };
                }
                if (loaded.status !== "loaded") {
                    publish({ ...state, switching: false });
                    return { ok: false, error: loaded.warning ?? notFoundError() };
                }
                sourceModel = loaded.file.model;
            }
            const name = suggestCopyProjectName(
                state.projects.map((project) => project.name),
                sourceModel.name ?? "",
                defaultNewProjectName(),
                copySuffix()
            );
            const clone = structuredClone(sourceModel);
            clone.name = name;
            // v1.8 §17.9: a copied project's initial model is legalised before its first write (the
            // new file is still written once at rev 1; an active source was already legal on open).
            // v1.10 §20.5.3: the use case solver runs right after the class solver.
            const legal = legalizeLoadedModel(clone, currentExportLang());
            const legalUseCase = legalizeLoadedUseCase(legal.model);
            const moved = [...legal.moved, ...legalUseCase.moved];
            const id = createId(
                "prj",
                state.projects.map((project) => project.id)
            );
            const createdAt = now().toISOString();
            const file: ModelFile = {
                schemaVersion: SCHEMA_VERSION,
                rev: 1,
                updatedAt: createdAt,
                model: legalUseCase.model
            };
            const persisted = await persistNewProject({ id, name, createdAt }, file);
            if (persisted.ok) {
                pendingAvoidMoved = moved;
                resetHistory();
            }
            return persisted;
        });

    return {
        subscribe: store.subscribe,

        getState(): ModelState {
            return state;
        },

        async load(): Promise<WorkspaceLoadResult | null> {
            cancelTimer();
            return enqueue(async () => {
                try {
                    const result = await loadWorkspace(plugin, { ...timeoutOptions, now });
                    indexPersisted = result.indexPersisted;
                    loadFailed = false;
                    revision = 0;
                    resetHistory();
                    const failedPersist = result.persistError !== undefined;
                    // v1.8 §17.9: startup opens the active project (incl. a legacy model.json migration).
                    const opened = await legalizeOpenedFile(result.index.activeProjectId, result.file);
                    pendingAvoidMoved = opened.moved;
                    const dirty = failedPersist || opened.error !== "";
                    const error = result.persistError ?? opened.error;
                    publish({
                        ...state,
                        file: opened.file,
                        loaded: true,
                        dirty,
                        saving: false,
                        savedAt: dirty ? "" : opened.file.updatedAt,
                        error,
                        loadWarning: result.warning ?? "",
                        notice: result.notice ?? "",
                        conflict: "",
                        projects: result.index.projects,
                        activeProjectId: result.index.activeProjectId,
                        switching: false
                    });
                    return { ...result, file: opened.file };
                } catch (error) {
                    const id = createId("prj", []);
                    const createdAt = now().toISOString();
                    loadFailed = true;
                    indexPersisted = false;
                    revision = 0;
                    resetHistory();
                    publish({
                        ...state,
                        file: createEmptyModelFile(),
                        loaded: true,
                        dirty: false,
                        saving: false,
                        savedAt: "",
                        error: errorMessage(error),
                        loadWarning: "",
                        notice: "",
                        conflict: "",
                        projects: [{ id, name: "", createdAt }],
                        activeProjectId: id,
                        switching: false
                    });
                    return null;
                }
            });
        },

        update(mutator: (draft: Model) => void, opts?: { coalesce?: string }): void {
            const prev = state.file.model;
            const draft = cloneModel(prev);
            mutator(draft);
            // AC-389: a commit that does not change the model is not a step (no push, no
            // revision bump, no dirty flag, no save scheduling).
            if (jsonEqual(draft, prev)) {
                return;
            }
            const at = now().getTime();
            const key = opts?.coalesce;
            const top = undoStack[undoStack.length - 1];
            const merges = key !== undefined && top !== undefined && top.key === key && at - top.at <= COALESCE_MS;
            if (merges) {
                // Same object + same field typed within the window: the existing entry's
                // pre-edit snapshot stays the undo point for the whole stream.
                top.at = at;
            } else {
                closeTopCoalesce();
                if (undoStack.length >= HISTORY_LIMIT) {
                    undoStack.shift();
                }
                undoStack.push({ model: prev, key, at, viewBefore: viewHooks?.get() });
            }
            pendingViewEntry = undoStack[undoStack.length - 1];
            queueViewAfterCapture();
            redoStack = [];
            revision += 1;
            publish({ ...state, file: { ...state.file, model: draft }, dirty: true, error: "" });
            schedule();
        },

        replaceModel(model: Model): void {
            const draft = cloneModel(model);
            // Loading the sample / clearing the canvas replaces only the active project's
            // content: the project name (= model.name) is kept (spec v1.4 §10.4 作用域).
            draft.name = state.file.model.name ?? "";
            closeTopCoalesce();
            if (undoStack.length >= HISTORY_LIMIT) {
                undoStack.shift();
            }
            undoStack.push({ model: state.file.model, at: now().getTime(), viewBefore: viewHooks?.get() });
            pendingViewEntry = undoStack[undoStack.length - 1];
            queueViewAfterCapture();
            redoStack = [];
            revision += 1;
            publish({ ...state, file: { ...state.file, model: draft }, dirty: true, error: "" });
            schedule();
        },

        undo(): boolean {
            const entry = undoStack[undoStack.length - 1];
            if (entry === undefined) {
                return false;
            }
            undoStack.pop();
            closeTopCoalesce();
            pendingViewEntry = null;
            const currentView = entry.viewAfter ?? viewHooks?.get();
            redoStack.push({ model: state.file.model, view: currentView });
            revision += 1;
            publish({ ...state, file: { ...state.file, model: entry.model }, dirty: true, error: "" });
            if (entry.viewBefore !== undefined) {
                viewHooks?.set(entry.viewBefore);
            }
            schedule();
            return true;
        },

        redo(): boolean {
            const entry = redoStack[redoStack.length - 1];
            if (entry === undefined) {
                return false;
            }
            redoStack.pop();
            closeTopCoalesce();
            pendingViewEntry = null;
            if (undoStack.length >= HISTORY_LIMIT) {
                undoStack.shift();
            }
            undoStack.push({ model: state.file.model, at: now().getTime(), viewBefore: viewHooks?.get() });
            revision += 1;
            publish({ ...state, file: { ...state.file, model: entry.model }, dirty: true, error: "" });
            if (entry.view !== undefined) {
                viewHooks?.set(entry.view);
            }
            schedule();
            return true;
        },

        endCoalesce(): void {
            closeTopCoalesce();
        },

        setViewHooks(hooks: { get: () => unknown; set: (view: unknown) => void } | null): void {
            viewHooks = hooks;
            if (hooks === null) {
                pendingViewEntry = null;
            }
        },

        canUndo(): boolean {
            return undoStack.length > 0;
        },

        canRedo(): boolean {
            return redoStack.length > 0;
        },

        flush(): Promise<boolean> {
            cancelTimer();
            return enqueue(saveActive);
        },

        createProject(): Promise<ProjectOpResult> {
            return enqueue(async () => {
                cancelTimer();
                publish({ ...state, switching: true });
                const saved = await saveActive();
                if (!saved) {
                    publish({ ...state, switching: false });
                    return { ok: false, error: state.error };
                }
                const name = suggestNewProjectName(
                    state.projects.map((project) => project.name),
                    defaultNewProjectName()
                );
                const id = createId(
                    "prj",
                    state.projects.map((project) => project.id)
                );
                const createdAt = now().toISOString();
                const file: ModelFile = {
                    schemaVersion: SCHEMA_VERSION,
                    rev: 1,
                    updatedAt: createdAt,
                    model: createEmptyModel(name)
                };
                const created = await persistNewProject({ id, name, createdAt }, file);
                if (created.ok) {
                    resetHistory();
                }
                return created;
            });
        },

        copyProject,

        duplicateProject(sourceId: string): Promise<ProjectOpResult> {
            return copyProject(sourceId);
        },

        switchProject(id: string): Promise<ProjectOpResult> {
            return enqueue(async () => {
                if (id === state.activeProjectId) {
                    return { ok: true, id };
                }
                const target = state.projects.find((project) => project.id === id);
                if (target === undefined) {
                    return { ok: false, error: notFoundError() };
                }
                cancelTimer();
                publish({ ...state, switching: true });
                const saved = await saveActive();
                if (!saved) {
                    publish({ ...state, switching: false });
                    return { ok: false, error: state.error };
                }
                let loaded: ProjectLoadResult;
                try {
                    loaded = await loadProjectFile(plugin, id, timeoutOptions);
                } catch (error) {
                    publish({ ...state, switching: false });
                    return { ok: false, error: errorMessage(error) };
                }
                if (loaded.status !== "loaded" && loaded.file.model.name === "" && target.name !== "") {
                    // Missing / corrupt project file: keep the project's last known name from the list.
                    loaded.file.model.name = target.name;
                }
                // v1.8 §17.9: the project is being opened — legalise legacy overlaps once, write back rev + 1.
                const opened = await legalizeOpenedFile(id, loaded.file);
                let nextProjects = state.projects;
                const healedName = loaded.status === "loaded" && loaded.file.model.name !== target.name ? loaded.file.model.name : null;
                if (healedName !== null) {
                    nextProjects = state.projects.map((project) => (project.id === id ? { ...project, name: healedName } : project));
                }
                // Index write failure does not block switching: the in-memory switch already succeeded
                // (only the default project on next open could be affected).
                try {
                    await updateIndexFile(
                        plugin,
                        (current) => {
                            current.activeProjectId = id;
                            if (healedName !== null) {
                                const entry = current.projects.find((candidate) => candidate.id === id);
                                if (entry !== undefined) {
                                    entry.name = healedName;
                                }
                            }
                            return current;
                        },
                        indexPersisted ? timeoutOptions : { ...timeoutOptions, fallback: memoryIndex() }
                    );
                    indexPersisted = true;
                } catch {
                    // Best effort.
                }
                const dirty = opened.error !== "";
                pendingAvoidMoved = opened.moved;
                publish({
                    ...state,
                    file: opened.file,
                    activeProjectId: id,
                    projects: nextProjects,
                    dirty,
                    saving: false,
                    savedAt: dirty ? "" : opened.file.updatedAt,
                    error: opened.error,
                    loadWarning: loaded.warning ?? "",
                    notice: "",
                    conflict: "",
                    switching: false
                });
                resetHistory();
                return { ok: true, id };
            });
        },

        renameProject(id: string, name: string): Promise<ProjectOpResult> {
            const cleanName = truncateProjectName(name, PROJECT_NAME_MAX);
            return enqueue(async () => {
                const target = state.projects.find((project) => project.id === id);
                if (target === undefined && id !== state.activeProjectId) {
                    return { ok: false, error: notFoundError() };
                }
                if (id === state.activeProjectId) {
                    cancelTimer();
                    if (state.file.model.name !== cleanName) {
                        const draft = cloneModel(state.file.model);
                        draft.name = cleanName;
                        revision += 1;
                        publish({ ...state, file: { ...state.file, model: draft }, dirty: true, error: "" });
                    }
                    const saved = await saveActive();
                    if (!saved) {
                        return { ok: false, error: state.error };
                    }
                    // Project-list rename is not an undoable step and clears both stacks (§24.2.3).
                    resetHistory();
                    return { ok: true, id };
                }
                let loaded: ProjectLoadResult;
                try {
                    loaded = await loadProjectFile(plugin, id, timeoutOptions);
                } catch (error) {
                    return { ok: false, error: errorMessage(error) };
                }
                if (loaded.status !== "loaded") {
                    return { ok: false, error: loaded.warning ?? notFoundError() };
                }
                const sourceFile = loaded.file;
                if (sourceFile.model.name === cleanName) {
                    return { ok: true, id };
                }
                const nextFile = nextModelFile(sourceFile, { ...sourceFile.model, name: cleanName }, now());
                try {
                    await saveProjectFile(plugin, id, nextFile, timeoutOptions);
                } catch (error) {
                    return { ok: false, error: errorMessage(error) };
                }
                // The project file is renamed: reflect it in memory; a failed index write is healed on next load.
                publish({
                    ...state,
                    projects: state.projects.map((project) => (project.id === id ? { ...project, name: cleanName } : project))
                });
                try {
                    await updateIndexFile(
                        plugin,
                        (current) => {
                            const entry = current.projects.find((candidate) => candidate.id === id);
                            if (entry !== undefined) {
                                entry.name = cleanName;
                            }
                            return current;
                        },
                        indexPersisted ? timeoutOptions : { ...timeoutOptions, fallback: memoryIndex() }
                    );
                    indexPersisted = true;
                } catch (error) {
                    return { ok: false, id, error: errorMessage(error) };
                }
                // Renaming a non-active project also clears the history (§24.2.3).
                resetHistory();
                return { ok: true, id };
            });
        },

        deleteProject(id: string): Promise<ProjectOpResult> {
            return enqueue(async () => {
                const indexInList = state.projects.findIndex((project) => project.id === id);
                if (indexInList < 0) {
                    return { ok: false, error: notFoundError() };
                }
                if (state.projects.length <= 1) {
                    return { ok: false, error: t("projectDeleteLast", "至少保留一个工程") };
                }
                const deletingActive = id === state.activeProjectId;
                // Deleting the active project activates the next one in the list, else the previous.
                const nextSummary = state.projects[indexInList + 1] ?? state.projects[indexInList - 1];
                if (deletingActive) {
                    // Discard the deleted project's pending edits (do not flush).
                    cancelTimer();
                }
                publish({ ...state, switching: true });
                let nextLoaded: ProjectLoadResult | null = null;
                if (deletingActive) {
                    try {
                        nextLoaded = await loadProjectFile(plugin, nextSummary.id, timeoutOptions);
                        if (nextLoaded.status !== "loaded" && nextLoaded.file.model.name === "" && nextSummary.name !== "") {
                            nextLoaded.file.model.name = nextSummary.name;
                        }
                    } catch (error) {
                        publish({ ...state, switching: false });
                        if (state.dirty) {
                            schedule();
                        }
                        return { ok: false, error: errorMessage(error) };
                    }
                }
                try {
                    await updateIndexFile(
                        plugin,
                        (current) => {
                            current.projects = current.projects.filter((project) => project.id !== id);
                            if (current.activeProjectId === id) {
                                current.activeProjectId = nextSummary.id;
                            }
                            return current;
                        },
                        indexPersisted ? timeoutOptions : { ...timeoutOptions, fallback: memoryIndex() }
                    );
                    indexPersisted = true;
                } catch (error) {
                    publish({ ...state, switching: false });
                    if (state.dirty) {
                        schedule();
                    }
                    return { ok: false, error: errorMessage(error) };
                }
                // Index no longer references the project: removing the file is best effort.
                await removeProjectFile(plugin, id, timeoutOptions).catch(() => false);
                const remaining = state.projects.filter((project) => project.id !== id);
                if (deletingActive && nextLoaded !== null) {
                    // v1.8 §17.9: the neighbouring project activated by the delete is being opened.
                    const opened = await legalizeOpenedFile(nextSummary.id, nextLoaded.file);
                    const dirty = opened.error !== "";
                    pendingAvoidMoved = opened.moved;
                    publish({
                        ...state,
                        file: opened.file,
                        projects: remaining,
                        activeProjectId: nextSummary.id,
                        dirty,
                        saving: false,
                        savedAt: dirty ? "" : opened.file.updatedAt,
                        error: opened.error,
                        loadWarning: nextLoaded.warning ?? "",
                        notice: "",
                        conflict: "",
                        switching: false
                    });
                } else {
                    publish({ ...state, projects: remaining, switching: false });
                }
                resetHistory();
                return { ok: true, id };
            });
        },

        consumeAvoidMoved(): string[] {
            const moved = pendingAvoidMoved;
            pendingAvoidMoved = [];
            return moved;
        },

        peekAvoidMoved(): string[] {
            return [...pendingAvoidMoved];
        },

        dispose(): void {
            cancelTimer();
        }
    };
}
