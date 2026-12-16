import { normalizeModel } from "@/model/uml/normalize";
import { createEmptyModel, UML_SCHEMA_VERSION, type Model, type ModelFile } from "@/model/uml/types";

/** File name inside SiYuan's plugin-private storage directory. */
export const MODEL_FILE = "model.json";
/** Backup file for a non-empty legacy (DDD, schema v1) model that is replaced by an empty UML model. */
export const LEGACY_BACKUP_FILE = "model.v1.backup.json";
export const SCHEMA_VERSION = UML_SCHEMA_VERSION;
export const STORAGE_TIMEOUT_MS = 5000;

export const LEGACY_BACKUP_NOTICE = "旧版 DDD 模型已备份到 model.v1.backup.json，当前为空模型";

/**
 * Structural subset of SiYuan's Plugin used for persistence, so storage can
 * be unit-tested with a fake plugin. `data` mirrors Plugin.data: the session
 * cache loadData falls back to when a read fails.
 */
export interface PluginLike {
    loadData(storageName: string): Promise<unknown>;
    saveData(storageName: string, content: unknown): Promise<unknown>;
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

/**
 * - "loaded": valid schema v2 file;
 * - "empty": no file yet (or an empty legacy DDD model silently reset);
 * - "recovered": unreadable content (or failed legacy backup) replaced by an empty model;
 * - "legacy-backed-up": non-empty legacy DDD model was backed up to model.v1.backup.json and replaced.
 */
export type LoadStatus = "loaded" | "empty" | "recovered" | "legacy-backed-up";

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

export interface TimeoutOptions {
    timeoutMs?: number;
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
 * Parses the value returned by Plugin.loadData into a schema v2 ModelFile.
 *
 * - Missing/empty content yields an empty UML file (first run).
 * - A legacy DDD file (schemaVersion 1, or a model carrying DDD keys) is reset:
 *   empty → silently to an empty UML model; non-empty → reported as
 *   "legacy-backed-up" so the caller can save the backup first.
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
        const rev = typeof revRaw === "number" && Number.isFinite(revRaw) && revRaw >= 0 ? Math.trunc(revRaw) : 0;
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
 * Loads model.json from plugin-private storage.
 *
 * SiYuan's loadData resolves to its session cache instead of rejecting when
 * reading fails; the cache entry is cleared first so a deleted/unreadable
 * file yields "" (empty) instead of a stale copy. Callers may pass
 * `clearCache: false` when they explicitly want the cached value.
 *
 * Legacy DDD data: an empty old model is silently replaced by the empty UML
 * model; a non-empty old model is first backed up to model.v1.backup.json,
 * then replaced by a fresh empty UML model (one-time notice).
 */
export async function loadModelFile(
    plugin: PluginLike,
    options: TimeoutOptions & { clearCache?: boolean } = {}
): Promise<LoadResult> {
    const timeoutMs = options.timeoutMs ?? STORAGE_TIMEOUT_MS;
    if (options.clearCache !== false && plugin.data !== null && typeof plugin.data === "object") {
        delete plugin.data[MODEL_FILE];
    }
    let raw: unknown;
    try {
        raw = await withTimeout(Promise.resolve(plugin.loadData(MODEL_FILE)), timeoutMs, "读取模型文件");
    } catch (error) {
        throw toStorageError(error, "读取模型失败");
    }
    const result = parseModelFile(raw);
    if (result.status === "legacy-backed-up") {
        try {
            await saveValue(plugin, LEGACY_BACKUP_FILE, result.legacyBackup, timeoutMs, "备份旧版模型失败");
        } catch (error) {
            const detail = error instanceof Error ? error.message : String(error);
            return {
                file: result.file,
                status: "recovered",
                warning: `旧版 DDD 模型备份失败（${detail}），已以空模型启动`
            };
        }
        // Persist the new empty UML file so the notice is shown only once.
        try {
            await saveValue(plugin, MODEL_FILE, result.file, timeoutMs, "写入新模型文件失败");
        } catch (error) {
            const detail = error instanceof Error ? error.message : String(error);
            return {
                file: result.file,
                status: "legacy-backed-up",
                notice: result.notice,
                warning: `旧版 DDD 模型已备份到 ${LEGACY_BACKUP_FILE}，但${detail}`
            };
        }
        return { file: result.file, status: "legacy-backed-up", notice: result.notice };
    }
    if (result.status === "empty") {
        // Legacy empty model was silently reset; persist the new empty file if the
        // raw value was a legacy one (no file yet needs no write).
        if (raw !== undefined && raw !== null && raw !== "") {
            try {
                await saveValue(plugin, MODEL_FILE, result.file, timeoutMs, "写入新模型文件失败");
            } catch {
                // Silent reset: a failed write simply repeats on the next load.
            }
        }
    }
    return result;
}

/**
 * Saves model.json and verifies the kernel response code. SiYuan's saveData
 * resolves with `{code, msg, data}`; a non-zero code (or a missing code) is a
 * failed write even though the promise fulfilled.
 */
export async function saveModelFile(
    plugin: PluginLike,
    file: ModelFile,
    options: TimeoutOptions = {}
): Promise<void> {
    const timeoutMs = options.timeoutMs ?? STORAGE_TIMEOUT_MS;
    await saveValue(plugin, MODEL_FILE, file, timeoutMs, "保存模型文件");
}

/** Builds the next persisted file: rev + 1 and a fresh ISO timestamp. */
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
