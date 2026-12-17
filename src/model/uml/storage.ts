import { createId } from "@/model/uml/ids";
import { normalizeModel } from "@/model/uml/normalize";
import { createEmptyModel, UML_SCHEMA_VERSION, type Model, type ModelFile } from "@/model/uml/types";

/**
 * Storage layout (0.2.0 §10.4 / technical plan #40):
 *
 *   index.json                  workspace index: ordered project summaries + active project id
 *   index.bak.json              rolling backup holding the previous valid index
 *   projects/<projectId>.json   one file per project (schema v4 envelope)
 *   model.json                  legacy single-model file (v2 / v3, or DDD v1): read once for
 *                               migration, then kept read-only — 0.2.0 never writes it again
 *   model.v1.backup.json        backup of a replaced legacy DDD v1 model (existing semantics)
 */

/** Legacy single-model file; kept read-only after migration. */
export const MODEL_FILE = "model.json";
/** Backup file for a non-empty legacy (DDD, schema v1) model that is replaced by an empty UML model. */
export const LEGACY_BACKUP_FILE = "model.v1.backup.json";
/** Workspace index file. */
export const INDEX_FILE = "index.json";
/** Rolling backup of the last valid workspace index. */
export const INDEX_BACKUP_FILE = "index.bak.json";
/** Storage path prefix for per-project files. */
export const PROJECTS_DIR = "projects";
/** Fixed project id of the model migrated from the legacy single-model `model.json`. */
export const LEGACY_PROJECT_ID = "prj-legacy";
/** Display label used in notices when a project name is empty. */
export const UNNAMED_PROJECT_LABEL = "未命名工程";
export const SCHEMA_VERSION = UML_SCHEMA_VERSION;
export const STORAGE_TIMEOUT_MS = 5000;

export const LEGACY_BACKUP_NOTICE = "旧版 DDD 模型已备份到 model.v1.backup.json，当前为空模型";
/** Shown when index.json was unreadable and the workspace index came from index.bak.json. */
export const INDEX_RECOVERED_WARNING = "工程索引已从备份恢复";
/** Loaded when the active project's file is missing on disk. */
export const PROJECT_MISSING_WARNING = "工程文件缺失，已重置为空工程";

/** One-time notice after the legacy model.json became the project `prj-legacy`. */
export function migratedNotice(name: string): string {
    const label = name.trim() === "" ? UNNAMED_PROJECT_LABEL : name;
    return `已将原有模型迁移为工程「${label}」`;
}

/**
 * Structural subset of SiYuan's Plugin used for persistence, so storage can
 * be unit-tested with a fake plugin. `data` mirrors Plugin.data: the session
 * cache loadData falls back to when a read fails. `removeData` is optional
 * (best-effort project deletion; a missing implementation leaves an orphan file).
 */
export interface PluginLike {
    loadData(storageName: string): Promise<unknown>;
    saveData(storageName: string, content: unknown): Promise<unknown>;
    removeData?(storageName: string): Promise<unknown>;
    data?: Record<string, unknown>;
}

export class StorageError extends Error {
    readonly code: number | string;

    constructor(message: string, code: number | string = "E_STORAGE") {
        super(message);
        this.name = "StorageError";
        this.code = code;
    }
}

/** Entry of the workspace index: list metadata only (the authoritative name lives in the project file). */
export interface ProjectSummary {
    /** "prj-…", also the project file name; never changes on rename. */
    id: string;
    /** Mirror of `model.name` for the project list (may be ""; authoritative value is in the project file). */
    name: string;
    /** ISO timestamp. */
    createdAt: string;
}

/**
 * Workspace index (`index.json`). `projects` order is the list order; new
 * projects are appended. No `updatedAt` so ordinary saves never rewrite it.
 */
export interface WorkspaceIndexFile {
    schemaVersion: 4;
    /** Index's own rev, bumped on every index write. */
    rev: number;
    /** Must exist in `projects`. */
    activeProjectId: string;
    /** At least one entry. */
    projects: ProjectSummary[];
}

/**
 * - "loaded": valid project file (schema v2 / v3 / v4, upgraded in memory);
 * - "empty": no file yet (or an empty legacy DDD model silently reset);
 * - "recovered": unreadable content (or failed legacy backup) replaced by an empty model;
 * - "legacy-backed-up": non-empty legacy DDD model was backed up to model.v1.backup.json and replaced.
 */
export type LoadStatus = "loaded" | "empty" | "recovered" | "legacy-backed-up";

/** Result of parsing the legacy single-model `model.json` (v2 / v3 UML, or DDD v1). */
export interface LoadResult {
    file: ModelFile;
    status: LoadStatus;
    /** For "legacy-backed-up": the raw legacy value to write to model.v1.backup.json. */
    legacyBackup?: unknown;
    /** One-time non-blocking notice ("legacy-backed-up"). */
    notice?: string;
    /** Human-readable warning when status is "recovered". */
    warning?: string;
}

/** Result of loading one project file. */
export type ProjectLoadStatus = "loaded" | "empty" | "recovered";

export interface ProjectLoadResult {
    file: ModelFile;
    status: ProjectLoadStatus;
    /** Missing file ("empty") or unreadable content ("recovered"). */
    warning?: string;
}

/**
 * - "loaded": index.json valid and the active project loaded;
 * - "index-recovered": index.json invalid/missing, index.bak.json valid (restored);
 * - "migrated": legacy model.json migrated to project `prj-legacy`;
 * - "empty": fresh workspace (no index and no legacy model);
 * - "legacy-backed-up": non-empty DDD v1 model backed up, fresh workspace;
 * - "recovered": unreadable legacy model.json, fresh workspace with a warning.
 */
export type WorkspaceLoadStatus = "loaded" | "index-recovered" | "migrated" | "empty" | "legacy-backed-up" | "recovered";

export interface WorkspaceLoadResult {
    index: WorkspaceIndexFile;
    /** The active project's file (already normalized, schemaVersion 4). */
    file: ModelFile;
    status: WorkspaceLoadStatus;
    /** One-time non-blocking notice (migration / DDD backup). */
    notice?: string;
    /** Non-blocking warning (index restored from backup, unreadable legacy file, missing / corrupt project file). */
    warning?: string;
    /** False when index.json is not persisted yet (fresh workspace, or a migration whose project / index write failed). */
    indexPersisted: boolean;
    /** Set when a migration write failed: the in-memory workspace is usable but must be saved (dirty + error). */
    persistError?: string;
}

export interface TimeoutOptions {
    timeoutMs?: number;
}

export interface UpdateIndexOptions extends TimeoutOptions {
    /**
     * Base index used when index.json is missing or unreadable on disk (fresh workspace,
     * a half-finished migration, or the in-memory index restored from index.bak.json whose
     * rewrite failed). When omitted, a missing or corrupt disk index aborts the update
     * instead of overwriting it.
     */
    fallback?: WorkspaceIndexFile | null;
}

export interface WorkspaceLoadOptions extends TimeoutOptions {
    now?: () => Date;
}

/**
 * SiYuan's saveData/loadData promises can stay pending forever when the
 * request layer intercepts a negative kernel code; every call is bounded.
 */
export function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => {
            if (!settled) {
                settled = true;
                reject(new StorageError(`${label}超时（${timeoutMs}ms）`, "E_TIMEOUT"));
            }
        }, timeoutMs);
        Promise.resolve(promise).then(
            (value) => {
                if (!settled) {
                    settled = true;
                    clearTimeout(timer);
                    resolve(value);
                }
            },
            (error) => {
                if (!settled) {
                    settled = true;
                    clearTimeout(timer);
                    reject(error);
                }
            }
        );
    });
}

function toStorageError(error: unknown, fallback: string): StorageError {
    if (error instanceof StorageError) {
        return error;
    }
    if (error !== null && typeof error === "object" && "code" in error) {
        const candidate = error as { code?: unknown; msg?: unknown };
        const code =
            typeof candidate.code === "number" || typeof candidate.code === "string"
                ? candidate.code
                : "E_STORAGE";
        const detail = typeof candidate.msg === "string" && candidate.msg !== "" ? candidate.msg : String(code);
        return new StorageError(`${fallback}：${detail}`, code);
    }
    const detail = error instanceof Error ? error.message : String(error);
    return new StorageError(`${fallback}：${detail}`);
}

export function createEmptyModelFile(updatedAt = ""): ModelFile {
    return { schemaVersion: SCHEMA_VERSION, rev: 0, updatedAt, model: createEmptyModel() };
}

function isObject(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isFiniteNonNegative(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

// ---- Project ids & paths ----

const PROJECT_ID_PATTERN = /^prj-[a-z0-9][a-z0-9-]{0,63}$/;

/** True for a safe project id ("prj-…" / "prj-legacy"); rejects path traversal or empty values. */
export function isProjectId(value: unknown): value is string {
    return typeof value === "string" && PROJECT_ID_PATTERN.test(value);
}

/** Storage path of one project file: `projects/<projectId>.json`. */
export function projectFile(projectId: string): string {
    return `${PROJECTS_DIR}/${projectId}.json`;
}

// ---- Legacy DDD (schema v1) detection (spec §9.1) ----

const DDD_MODEL_KEYS = ["contexts", "relationships", "aggregates", "domainServices", "aggregateReferences"] as const;

function looksLikeDddModel(value: Record<string, unknown>): boolean {
    return DDD_MODEL_KEYS.some((key) => key in value);
}

/** An old DDD model counts as empty when every DDD collection is empty or absent. */
function isDddModelEmpty(value: Record<string, unknown>): boolean {
    for (const key of DDD_MODEL_KEYS) {
        const collection = value[key];
        if (Array.isArray(collection) && collection.length > 0) {
            return false;
        }
        if (collection !== undefined && collection !== null && !Array.isArray(collection)) {
            return false;
        }
    }
    return true;
}

const UML_MODEL_KEYS = ["name", "packages", "classifiers", "relations"] as const;

function looksLikeUmlModel(value: Record<string, unknown>): boolean {
    return UML_MODEL_KEYS.some((key) => key in value);
}

function recovered(reason: string): LoadResult {
    return {
        file: createEmptyModelFile(),
        status: "recovered",
        warning: `${reason}，已重置为空模型`
    };
}

function legacyResult(legacyModel: Record<string, unknown>, rawValue: unknown): LoadResult {
    if (isDddModelEmpty(legacyModel)) {
        // Empty legacy model: silently reset to an empty UML model.
        return { file: createEmptyModelFile(), status: "empty" };
    }
    return {
        file: createEmptyModelFile(),
        status: "legacy-backed-up",
        legacyBackup: rawValue,
        notice: LEGACY_BACKUP_NOTICE
    };
}

/**
 * Parses the legacy single-model `model.json` into a schema v4 ModelFile.
 *
 * - Missing/empty content yields an empty UML file (first run).
 * - A legacy DDD file (schemaVersion 1, or a model carrying DDD keys) is reset:
 *   empty → silently to an empty UML model; non-empty → reported as
 *   "legacy-backed-up" so the caller can save the backup first.
 * - UML wrappers (schema v2 / v3 / v4) are normalized and upgraded in memory.
 * - Unreadable content is recovered as an empty model with a warning.
 */
export function parseModelFile(raw: unknown): LoadResult {
    if (raw === undefined || raw === null) {
        return { file: createEmptyModelFile(), status: "empty" };
    }
    if (typeof raw === "string") {
        const trimmed = raw.trim();
        if (trimmed === "") {
            return { file: createEmptyModelFile(), status: "empty" };
        }
        let parsed: unknown;
        try {
            parsed = JSON.parse(trimmed);
        } catch {
            return recovered("model.json 内容不是有效的 JSON");
        }
        return parseModelFile(parsed);
    }
    if (!isObject(raw)) {
        return recovered("model.json 格式无法识别");
    }
    if ("model" in raw) {
        if (!isObject(raw.model)) {
            return recovered("model.json 缺少模型数据");
        }
        if (raw.schemaVersion === 1 || looksLikeDddModel(raw.model)) {
            return legacyResult(raw.model, raw);
        }
        const revRaw = raw.rev;
        const rev = isFiniteNonNegative(revRaw) ? Math.trunc(revRaw) : 0;
        const updatedAt = typeof raw.updatedAt === "string" ? raw.updatedAt : "";
        return {
            file: {
                schemaVersion: SCHEMA_VERSION,
                rev,
                updatedAt,
                model: normalizeModel(raw.model)
            },
            status: "loaded"
        };
    }
    if (looksLikeDddModel(raw)) {
        return legacyResult(raw, raw);
    }
    if (!looksLikeUmlModel(raw)) {
        return recovered("model.json 缺少模型数据");
    }
    // Bare UML model object (no storage wrapper).
    return {
        file: {
            schemaVersion: SCHEMA_VERSION,
            rev: 0,
            updatedAt: "",
            model: normalizeModel(raw)
        },
        status: "loaded"
    };
}

// ---- Project files ----

export type ProjectFileParse = { ok: true; file: ModelFile } | { ok: false; reason: string };

/**
 * Parses one project file (`projects/<id>.json`). Accepts schema v2 / v3 / v4
 * wrappers (the Model shape is identical; v4 only bumps the envelope) and a
 * bare UML model object. Legacy DDD v1 data is rejected here — that downgrade
 * path only applies to the old `model.json`.
 */
export function parseProjectFile(raw: unknown): ProjectFileParse {
    if (typeof raw === "string") {
        const trimmed = raw.trim();
        if (trimmed === "") {
            return { ok: false, reason: "工程文件内容为空" };
        }
        let parsed: unknown;
        try {
            parsed = JSON.parse(trimmed);
        } catch {
            return { ok: false, reason: "工程文件内容不是有效的 JSON" };
        }
        return parseProjectFile(parsed);
    }
    if (!isObject(raw)) {
        return { ok: false, reason: "工程文件格式无法识别" };
    }
    if ("model" in raw) {
        if (!isObject(raw.model)) {
            return { ok: false, reason: "工程文件缺少模型数据" };
        }
        const version = raw.schemaVersion;
        if (version !== 2 && version !== 3 && version !== SCHEMA_VERSION) {
            return { ok: false, reason: "工程文件版本无法识别" };
        }
        if (looksLikeDddModel(raw.model)) {
            return { ok: false, reason: "工程文件格式无法识别" };
        }
        const rev = isFiniteNonNegative(raw.rev) ? Math.trunc(raw.rev) : 0;
        const updatedAt = typeof raw.updatedAt === "string" ? raw.updatedAt : "";
        return {
            ok: true,
            file: {
                schemaVersion: SCHEMA_VERSION,
                rev,
                updatedAt,
                model: normalizeModel(raw.model)
            }
        };
    }
    if (looksLikeDddModel(raw) || !looksLikeUmlModel(raw)) {
        return { ok: false, reason: "工程文件格式无法识别" };
    }
    return {
        ok: true,
        file: {
            schemaVersion: SCHEMA_VERSION,
            rev: 0,
            updatedAt: "",
            model: normalizeModel(raw)
        }
    };
}

function isBlankRaw(raw: unknown): boolean {
    return raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "");
}

async function readStorage(plugin: PluginLike, storageName: string, timeoutMs: number, label: string): Promise<unknown> {
    if (plugin.data !== null && typeof plugin.data === "object") {
        delete plugin.data[storageName];
    }
    try {
        return await withTimeout(Promise.resolve(plugin.loadData(storageName)), timeoutMs, label);
    } catch (error) {
        throw toStorageError(error, label);
    }
}

async function saveValue(plugin: PluginLike, storageName: string, content: unknown, timeoutMs: number, label: string): Promise<void> {
    let response: unknown;
    try {
        response = await withTimeout(Promise.resolve(plugin.saveData(storageName, content)), timeoutMs, label);
    } catch (error) {
        throw toStorageError(error, label);
    }
    const valid =
        response !== null &&
        typeof response === "object" &&
        typeof (response as { code?: unknown }).code === "number" &&
        (response as { code: number }).code === 0;
    if (!valid) {
        let detail = "未知错误";
        let code: number | string = "E_BAD_RESPONSE";
        if (response !== null && typeof response === "object") {
            const candidate = response as { code?: unknown; msg?: unknown };
            if (typeof candidate.code === "number") {
                code = candidate.code;
            }
            const msg = typeof candidate.msg === "string" ? candidate.msg : "";
            if (typeof candidate.code === "number") {
                detail = msg !== "" ? msg : `内核返回 code ${candidate.code}`;
            } else {
                detail = msg !== "" ? `${msg}（响应缺少 code）` : "响应缺少 code";
            }
        }
        throw new StorageError(`${label}：${detail}`, code);
    }
}

/**
 * Loads one project file. Missing / empty content yields an empty model with a
 * warning; unreadable content yields an empty model with a recovery warning;
 * a failed read (timeout / rejection) throws a StorageError.
 */
export async function loadProjectFile(
    plugin: PluginLike,
    projectId: string,
    options: TimeoutOptions = {}
): Promise<ProjectLoadResult> {
    if (!isProjectId(projectId)) {
        throw new StorageError(`工程 id 不合法：${String(projectId)}`, "E_PROJECT_ID");
    }
    const timeoutMs = options.timeoutMs ?? STORAGE_TIMEOUT_MS;
    const raw = await readStorage(plugin, projectFile(projectId), timeoutMs, "读取工程文件");
    if (isBlankRaw(raw)) {
        return { file: createEmptyModelFile(), status: "empty", warning: PROJECT_MISSING_WARNING };
    }
    const parsed = parseProjectFile(raw);
    if (!parsed.ok) {
        return { file: createEmptyModelFile(), status: "recovered", warning: `${parsed.reason}，已重置为空工程` };
    }
    return { file: parsed.file, status: "loaded" };
}

/** Saves one project file to `projects/<projectId>.json` (verifies kernel code === 0). */
export async function saveProjectFile(
    plugin: PluginLike,
    projectId: string,
    file: ModelFile,
    options: TimeoutOptions = {}
): Promise<void> {
    if (!isProjectId(projectId)) {
        throw new StorageError(`工程 id 不合法：${String(projectId)}`, "E_PROJECT_ID");
    }
    const timeoutMs = options.timeoutMs ?? STORAGE_TIMEOUT_MS;
    await saveValue(plugin, projectFile(projectId), file, timeoutMs, "保存工程文件");
}

function isNotFoundError(error: unknown): boolean {
    if (error !== null && typeof error === "object") {
        const candidate = error as { code?: unknown; msg?: unknown; message?: unknown };
        if (candidate.code === 404 || candidate.code === "404") {
            return true;
        }
        const text = `${typeof candidate.msg === "string" ? candidate.msg : ""} ${typeof candidate.message === "string" ? candidate.message : ""}`.toLowerCase();
        if (/\b404\b|not\s*found|no such file/.test(text)) {
            return true;
        }
    }
    return false;
}

/**
 * Best-effort removal of a project file (`Plugin.removeData`). Resolves true
 * when the file is gone: kernel code 0, a 404 (already missing), or a
 * rejected request that reports 404. Never throws; returns false when the
 * plugin has no removeData or the removal failed (an orphan file is harmless).
 */
export async function removeProjectFile(
    plugin: PluginLike,
    projectId: string,
    options: TimeoutOptions = {}
): Promise<boolean> {
    if (!isProjectId(projectId) || typeof plugin.removeData !== "function") {
        return false;
    }
    const timeoutMs = options.timeoutMs ?? STORAGE_TIMEOUT_MS;
    const storageName = projectFile(projectId);
    try {
        const response = await withTimeout(Promise.resolve(plugin.removeData(storageName)), timeoutMs, "删除工程文件");
        if (plugin.data !== null && typeof plugin.data === "object") {
            delete plugin.data[storageName];
        }
        if (response !== null && typeof response === "object") {
            const code = (response as { code?: unknown }).code;
            if (code === 0 || code === 404 || code === "404") {
                return true;
            }
            if (typeof code === "number" || typeof code === "string") {
                return false;
            }
        }
        return true;
    } catch (error) {
        return isNotFoundError(error);
    }
}

// ---- Workspace index ----

/** Validates and normalizes a workspace index; returns null for anything malformed. */
export function parseIndexFile(raw: unknown): WorkspaceIndexFile | null {
    if (typeof raw === "string") {
        const trimmed = raw.trim();
        if (trimmed === "") {
            return null;
        }
        let parsed: unknown;
        try {
            parsed = JSON.parse(trimmed);
        } catch {
            return null;
        }
        return parseIndexFile(parsed);
    }
    if (!isObject(raw) || raw.schemaVersion !== SCHEMA_VERSION) {
        return null;
    }
    if (!isFiniteNonNegative(raw.rev)) {
        return null;
    }
    if (!Array.isArray(raw.projects) || raw.projects.length === 0) {
        return null;
    }
    const projects: ProjectSummary[] = [];
    const seen = new Set<string>();
    for (const entry of raw.projects) {
        if (!isObject(entry) || !isProjectId(entry.id) || seen.has(entry.id)) {
            return null;
        }
        if (typeof entry.name !== "string" || typeof entry.createdAt !== "string") {
            return null;
        }
        seen.add(entry.id);
        projects.push({ id: entry.id, name: entry.name, createdAt: entry.createdAt });
    }
    if (!isProjectId(raw.activeProjectId) || !seen.has(raw.activeProjectId)) {
        return null;
    }
    return {
        schemaVersion: SCHEMA_VERSION,
        rev: Math.trunc(raw.rev),
        activeProjectId: raw.activeProjectId,
        projects
    };
}

export function serializeIndexFile(index: WorkspaceIndexFile): string {
    return `${JSON.stringify(index, null, 2)}\n`;
}

/**
 * Reads index.json. Returns the parsed index, or null when the file is
 * missing / empty / malformed. A failed read (timeout / rejection) throws.
 */
export async function loadIndexFile(plugin: PluginLike, options: TimeoutOptions = {}): Promise<WorkspaceIndexFile | null> {
    const timeoutMs = options.timeoutMs ?? STORAGE_TIMEOUT_MS;
    const raw = await readStorage(plugin, INDEX_FILE, timeoutMs, "读取工程索引");
    return parseIndexFile(raw);
}

/** Reads index.bak.json (best effort: unreadable / missing / failed reads → null). */
export async function loadIndexBackupFile(plugin: PluginLike, options: TimeoutOptions = {}): Promise<WorkspaceIndexFile | null> {
    const timeoutMs = options.timeoutMs ?? STORAGE_TIMEOUT_MS;
    try {
        const raw = await readStorage(plugin, INDEX_BACKUP_FILE, timeoutMs, "读取工程索引备份");
        return parseIndexFile(raw);
    } catch {
        return null;
    }
}

/** Writes index.json and verifies the kernel response. */
export async function saveIndexFile(plugin: PluginLike, index: WorkspaceIndexFile, options: TimeoutOptions = {}): Promise<void> {
    const timeoutMs = options.timeoutMs ?? STORAGE_TIMEOUT_MS;
    await saveValue(plugin, INDEX_FILE, index, timeoutMs, "保存工程索引");
}

/**
 * Read-modify-write of the workspace index (multi-window safe):
 * 1. re-read index.json from disk; a valid disk index is the base, so entries
 *    added / renamed / activated by another window are preserved;
 * 2. a missing or corrupt disk index falls back to `options.fallback` when the
 *    caller supplied one (fresh workspace, half-finished migration, or an index
 *    restored from backup); without a fallback a corrupt index aborts;
 * 3. `mutate` edits only the fields of this operation; the result is validated
 *    and written with rev = base.rev + 1;
 * 4. the previous valid index is first written to index.bak.json (best effort)
 *    as the rolling backup, then index.json is written (failure throws).
 */
export async function updateIndexFile(
    plugin: PluginLike,
    mutate: (index: WorkspaceIndexFile) => WorkspaceIndexFile,
    options: UpdateIndexOptions = {}
): Promise<WorkspaceIndexFile> {
    const timeoutMs = options.timeoutMs ?? STORAGE_TIMEOUT_MS;
    const raw = await readStorage(plugin, INDEX_FILE, timeoutMs, "读取工程索引");
    const diskIndex = parseIndexFile(raw);
    let base: WorkspaceIndexFile;
    if (diskIndex !== null) {
        base = diskIndex;
    } else if (options.fallback !== undefined && options.fallback !== null) {
        base = options.fallback;
    } else {
        throw new StorageError("工程索引损坏或无法读取，已中止索引更新", "E_INDEX_INVALID");
    }
    const draft: WorkspaceIndexFile = {
        schemaVersion: SCHEMA_VERSION,
        rev: base.rev,
        activeProjectId: base.activeProjectId,
        projects: base.projects.map((project) => ({ ...project }))
    };
    const mutated = mutate(draft);
    const validated = parseIndexFile(mutated);
    if (validated === null) {
        throw new StorageError("索引内容不合法，已中止索引更新", "E_INDEX_INVALID");
    }
    const next: WorkspaceIndexFile = {
        schemaVersion: SCHEMA_VERSION,
        rev: base.rev + 1,
        activeProjectId: validated.activeProjectId,
        projects: validated.projects
    };
    if (diskIndex !== null) {
        try {
            await saveValue(plugin, INDEX_BACKUP_FILE, diskIndex, timeoutMs, "备份工程索引");
        } catch {
            // Rolling backup is best effort; the new index write below is authoritative.
        }
    }
    await saveIndexFile(plugin, next, { timeoutMs });
    return next;
}

// ---- Workspace loading & legacy migration ----

function freshWorkspace(nowIso: string): { index: WorkspaceIndexFile; file: ModelFile } {
    const id = createId("prj", []);
    const file = createEmptyModelFile();
    const index: WorkspaceIndexFile = {
        schemaVersion: SCHEMA_VERSION,
        rev: 0,
        activeProjectId: id,
        projects: [{ id, name: "", createdAt: nowIso }]
    };
    return { index, file };
}

function joinWarnings(...parts: (string | undefined)[]): string | undefined {
    const joined = parts.filter((part): part is string => part !== undefined && part !== "").join("；");
    return joined === "" ? undefined : joined;
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

/**
 * Loads the workspace (0.2.0 §10.4 / #40 §3): decides in this order —
 *
 * 1. `index.json` valid → load the active project from `projects/<id>.json`.
 *    The project file is authoritative for the name: a stale index mirror is
 *    healed in memory and written back (best effort).
 * 2. `index.json` missing / corrupt, `index.bak.json` valid → restore from the
 *    backup, rewrite index.json (best effort) and warn「工程索引已从备份恢复」.
 * 3. otherwise read the legacy `model.json`:
 *    - missing / empty → fresh workspace (one in-memory project, not written
 *      until the first save);
 *    - legacy DDD v1 empty → fresh workspace; non-empty → back up to
 *      model.v1.backup.json (warning on failure) then a fresh workspace;
 *    - unreadable → fresh workspace with the existing recovery warning, no writes;
 *    - valid v2 / v3 (or bare model) → migrate to `prj-legacy`: the project
 *      file keeps rev / updatedAt / layout losslessly; an existing readable
 *      `projects/prj-legacy.json` is adopted instead of being overwritten
 *      (idempotent re-entry after a crash or a failed index write). Then the
 *      index is written. `model.json` is never modified or rewritten.
 *      A failed write leaves the in-memory workspace usable (indexPersisted
 *      false + persistError) so the store can retry: project file first, then index.
 */
export async function loadWorkspace(plugin: PluginLike, options: WorkspaceLoadOptions = {}): Promise<WorkspaceLoadResult> {
    const timeoutMs = options.timeoutMs ?? STORAGE_TIMEOUT_MS;
    const now = options.now ?? (() => new Date());
    const nowIso = now().toISOString();

    // 1. index.json
    let index: WorkspaceIndexFile | null = await loadIndexFile(plugin, { timeoutMs });
    let indexPersisted = false;
    let status: WorkspaceLoadStatus = "loaded";
    let warning: string | undefined;

    if (index !== null) {
        indexPersisted = true;
    } else {
        // 2. index.bak.json
        const backup = await loadIndexBackupFile(plugin, { timeoutMs });
        if (backup !== null) {
            index = backup;
            status = "index-recovered";
            warning = INDEX_RECOVERED_WARNING;
            try {
                await saveIndexFile(plugin, backup, { timeoutMs });
                indexPersisted = true;
            } catch {
                // The backup is still on disk; the next index write retries restoring index.json.
                indexPersisted = false;
            }
        }
    }

    if (index !== null) {
        const activeId = index.activeProjectId;
        const summary = index.projects.find((project) => project.id === activeId)!;
        const project = await loadProjectFile(plugin, activeId, { timeoutMs });
        if (project.status !== "loaded" && project.file.model.name === "" && summary.name !== "") {
            // Missing / corrupt project file: keep the project's last known name from the index mirror.
            project.file.model.name = summary.name;
        }
        let loadedIndex = index;
        if (project.status === "loaded" && project.file.model.name !== summary.name) {
            const authoritativeName = project.file.model.name;
            const healedProjects = index.projects.map((entry) =>
                entry.id === activeId ? { ...entry, name: authoritativeName } : entry
            );
            loadedIndex = { ...index, projects: healedProjects };
            try {
                const saved = await updateIndexFile(
                    plugin,
                    (current) => {
                        const entry = current.projects.find((candidate) => candidate.id === activeId);
                        if (entry !== undefined) {
                            entry.name = authoritativeName;
                        }
                        return current;
                    },
                    indexPersisted ? { timeoutMs } : { timeoutMs, fallback: index }
                );
                indexPersisted = true;
                // Keep this window's active project (it loaded that file); other entries come from disk.
                // If another window deleted it concurrently, keep the in-memory list instead.
                if (saved.projects.some((entry) => entry.id === activeId)) {
                    loadedIndex = {
                        schemaVersion: SCHEMA_VERSION,
                        rev: saved.rev,
                        activeProjectId: index.activeProjectId,
                        projects: saved.projects.map((entry) =>
                            entry.id === activeId ? { ...entry, name: authoritativeName } : entry
                        )
                    };
                }
            } catch {
                // Best effort: the in-memory name is healed and the next index write retries.
            }
        }
        return {
            index: loadedIndex,
            file: project.file,
            status,
            warning: joinWarnings(warning, project.warning),
            indexPersisted
        };
    }

    // 3. Legacy model.json (never written by 0.2.0).
    const rawLegacy = await readStorage(plugin, MODEL_FILE, timeoutMs, "读取模型文件");
    const parsed = parseModelFile(rawLegacy);

    if (parsed.status === "empty") {
        const fresh = freshWorkspace(nowIso);
        return { ...fresh, status: "empty", indexPersisted: false };
    }

    if (parsed.status === "legacy-backed-up") {
        try {
            await saveValue(plugin, LEGACY_BACKUP_FILE, parsed.legacyBackup, timeoutMs, "备份旧版模型失败");
        } catch (error) {
            const fresh = freshWorkspace(nowIso);
            return {
                ...fresh,
                status: "recovered",
                warning: `旧版 DDD 模型备份失败（${errorMessage(error)}），已以空模型启动`,
                indexPersisted: false
            };
        }
        const fresh = freshWorkspace(nowIso);
        return { ...fresh, status: "legacy-backed-up", notice: parsed.notice, indexPersisted: false };
    }

    if (parsed.status === "recovered") {
        const fresh = freshWorkspace(nowIso);
        return { ...fresh, status: "recovered", warning: parsed.warning, indexPersisted: false };
    }

    // parsed.status === "loaded": migrate the legacy single model into project `prj-legacy`.
    let adopted: ModelFile | null = null;
    try {
        const existing = await loadProjectFile(plugin, LEGACY_PROJECT_ID, { timeoutMs });
        if (existing.status === "loaded") {
            adopted = existing.file;
        }
    } catch {
        // Treat an unreadable existing file as absent; the write below reports any real failure.
    }
    const legacyFile: ModelFile =
        adopted ?? {
            schemaVersion: SCHEMA_VERSION,
            rev: parsed.file.rev,
            updatedAt: parsed.file.updatedAt !== "" ? parsed.file.updatedAt : nowIso,
            model: parsed.file.model
        };
    const legacyName = legacyFile.model.name ?? "";
    const summary: ProjectSummary = { id: LEGACY_PROJECT_ID, name: legacyName, createdAt: nowIso };
    const migratedIndex: WorkspaceIndexFile = {
        schemaVersion: SCHEMA_VERSION,
        rev: 1,
        activeProjectId: LEGACY_PROJECT_ID,
        projects: [summary]
    };
    let persistError: string | undefined;
    if (adopted === null) {
        try {
            await saveProjectFile(plugin, LEGACY_PROJECT_ID, legacyFile, { timeoutMs });
        } catch (error) {
            // Do not write the index when the project file failed: retry writes the project file first.
            persistError = errorMessage(error);
        }
    }
    if (persistError === undefined) {
        try {
            await saveIndexFile(plugin, migratedIndex, { timeoutMs });
            indexPersisted = true;
        } catch (error) {
            persistError = errorMessage(error);
        }
    }
    return {
        index: migratedIndex,
        file: legacyFile,
        status: "migrated",
        notice: migratedNotice(legacyName),
        indexPersisted,
        persistError
    };
}

/** Builds the next persisted project file: rev + 1 and a fresh ISO timestamp. */
export function nextModelFile(
    previous: ModelFile,
    model: Model,
    now: Date = new Date(),
    minimumRev: number = previous.rev
): ModelFile {
    const base = Math.max(previous.rev, minimumRev);
    return {
        schemaVersion: SCHEMA_VERSION,
        rev: base + 1,
        updatedAt: now.toISOString(),
        model
    };
}

/** Serializes a ModelFile (pretty JSON with trailing newline). */
export function serializeModelFile(file: ModelFile): string {
    return `${JSON.stringify(file, null, 2)}\n`;
}
