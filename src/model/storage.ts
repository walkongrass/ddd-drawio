import { normalizeModel } from "@/model/ddd/normalize";
import { createEmptyModel, type Model, type ModelFile } from "@/model/ddd/types";

/** File name inside SiYuan's plugin-private storage directory. */
export const MODEL_FILE = "model.json";
export const SCHEMA_VERSION = 1 as const;
export const STORAGE_TIMEOUT_MS = 5000;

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

export type LoadStatus = "loaded" | "empty" | "recovered";

export interface LoadResult {
    file: ModelFile;
    /** "loaded": valid file; "empty": no file yet; "recovered": unreadable content replaced by an empty model. */
    status: LoadStatus;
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

const MODEL_KEYS = [
    "name",
    "description",
    "contexts",
    "relationships",
    "aggregates",
    "domainServices",
    "aggregateReferences",
    "noteRef"
] as const;

function looksLikeModel(value: Record<string, unknown>): boolean {
    return MODEL_KEYS.some((key) => key in value);
}

function recovered(reason: string): LoadResult {
    return {
        file: createEmptyModelFile(),
        status: "recovered",
        warning: `${reason}，已重置为空模型`
    };
}

/**
 * Parses the value returned by Plugin.loadData into a ModelFile, normalizing
 * the model over schema defaults. Missing/empty content yields an empty file
 * (first run); unreadable content is recovered as an empty model with a
 * warning so startup never crashes on a corrupted model.json.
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
    if (!looksLikeModel(raw)) {
        return recovered("model.json 缺少模型数据");
    }
    // Legacy / bare model object (no storage wrapper).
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

/**
 * Loads model.json from plugin-private storage.
 *
 * SiYuan's loadData resolves to its session cache instead of rejecting when
 * reading fails; the cache entry is cleared first so a deleted/unreadable
 * file yields "" (empty) instead of a stale copy. Callers may pass
 * `clearCache: false` when they explicitly want the cached value.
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
    return parseModelFile(raw);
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
    let response: unknown;
    try {
        response = await withTimeout(Promise.resolve(plugin.saveData(MODEL_FILE, file)), timeoutMs, "保存模型文件");
    } catch (error) {
        throw toStorageError(error, "保存模型失败");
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
        throw new StorageError(`保存模型失败：${detail}`, code);
    }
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

/** Serializes a ModelFile for the "export model JSON" backup action. */
export function serializeModelFile(file: ModelFile): string {
    return `${JSON.stringify(file, null, 2)}\n`;
}

/**
 * Parses a user-supplied JSON backup (our own export wrapper, or a bare
 * Model object) into a fresh ModelFile whose rev restarts from 0 so the next
 * save never looks like a newer write to another window.
 */
export function parseImportedModelJson(text: string): ModelFile {
    const trimmed = (text ?? "").trim();
    if (trimmed === "") {
        throw new StorageError("导入文件为空", "E_IMPORT");
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(trimmed);
    } catch {
        throw new StorageError("导入文件不是有效的 JSON", "E_IMPORT");
    }
    if (!isObject(parsed)) {
        throw new StorageError("导入文件不是有效的模型 JSON", "E_IMPORT");
    }
    if ("model" in parsed) {
        if (!isObject(parsed.model)) {
            throw new StorageError("导入文件缺少模型数据", "E_IMPORT");
        }
        return {
            schemaVersion: SCHEMA_VERSION,
            rev: 0,
            updatedAt: "",
            model: normalizeModel(parsed.model)
        };
    }
    if (!looksLikeModel(parsed)) {
        throw new StorageError("导入文件不是有效的模型 JSON", "E_IMPORT");
    }
    return {
        schemaVersion: SCHEMA_VERSION,
        rev: 0,
        updatedAt: "",
        model: normalizeModel(parsed)
    };
}
