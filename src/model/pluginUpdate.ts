import { fetchSyncPost } from "siyuan";
import { writable, type Readable } from "svelte/store";

/**
 * Plugin update detection (spec v1.13 §22.4, AC-331–336).
 *
 * Ported from the verified daily-todo-kanban 1.5.7+ implementation
 * (`src/model/pluginUpdate.ts`), adapted to this plugin's package name,
 * localStorage keys and transport (no api layer here: the default transport
 * posts straight to the SiYuan kernel and unwraps its `{code, msg, data}`
 * envelope like the board's `post()` helper did).
 */

/** Package name used by the SiYuan bazaar for this plugin. */
export const UPDATE_PACKAGE_NAME = "ddd-drawio";
/** Automatic check TTL: opening the panel within this window reuses the cache. */
export const UPDATE_CHECK_TTL_MS = 30 * 60 * 1000;
/** localStorage key holding the last check attempt and latest version. */
export const UPDATE_CACHE_KEY = "siyuan-uml-ddd-update-check-v1";
/** localStorage marker written on success, consumed once by the reloaded plugin. */
export const UPDATE_SUCCESS_KEY = "siyuan-uml-ddd-update-success-v1";
/** Failure reason shown in the toast is truncated to this many characters. */
export const UPDATE_REASON_MAX_LENGTH = 60;

export type UpdatePhase = "idle" | "checking" | "available" | "updating" | "failed";

export interface PluginUpdateState {
    phase: UpdatePhase;
    currentVersion: string;
    latestVersion: string;
    /** Failure reason for the last update attempt ("" when healthy). */
    error: string;
    /** ISO timestamp of the last check attempt ("" when never checked). */
    lastCheckedAt: string;
}

export function initialUpdateState(currentVersion = ""): PluginUpdateState {
    return {
        phase: "idle",
        currentVersion,
        latestVersion: "",
        error: "",
        lastCheckedAt: ""
    };
}

// ---- Version comparison ----

export interface ParsedVersion {
    core: [number, number, number];
    /** Pre-release identifier without the leading "-" ("" for releases). */
    pre: string;
}

const VERSION_RE = /^v?(\d+(?:\.\d+){0,2})(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

export function parseVersion(raw: string): ParsedVersion | null {
    const match = VERSION_RE.exec(raw.trim());
    if (match === null) {
        return null;
    }
    const parts = match[1].split(".").map(Number);
    while (parts.length < 3) {
        parts.push(0);
    }
    return { core: [parts[0], parts[1], parts[2]], pre: match[2] ?? "" };
}

/**
 * Compares two semantic versions. Returns -1/0/1, or null when either input
 * is not a version. Pre-releases sort below the matching release.
 */
export function compareVersions(left: string, right: string): number | null {
    const a = parseVersion(left);
    const b = parseVersion(right);
    if (a === null || b === null) {
        return null;
    }
    for (let index = 0; index < 3; index += 1) {
        if (a.core[index] !== b.core[index]) {
            return a.core[index] < b.core[index] ? -1 : 1;
        }
    }
    if (a.pre === b.pre) {
        return 0;
    }
    if (a.pre === "") {
        return 1;
    }
    if (b.pre === "") {
        return -1;
    }
    return a.pre < b.pre ? -1 : 1;
}

/** True when `latest` is a valid version strictly newer than `current`. */
export function isNewerVersion(latest: string, current: string): boolean {
    const result = compareVersions(latest, current);
    return result !== null && result > 0;
}

// ---- Bazaar API ----

export type UpdateTransport = (url: string, body?: Record<string, unknown>) => Promise<any>;

/**
 * Default transport: SiYuan kernel POST. The kernel answers
 * `{code, msg, data}`; code !== 0 (e.g. offline bazaar: code 1) rejects so the
 * controller treats it as a silent failed check / failed update, mirroring the
 * board's `post()` helper.
 */
async function kernelTransport(url: string, body?: Record<string, unknown>): Promise<any> {
    const response = (await fetchSyncPost(url, body)) as { code?: number; msg?: string; data?: unknown } | null | undefined;
    if (response?.code !== 0) {
        throw new Error(response?.msg ?? "Kernel API request failed");
    }
    return response.data;
}

export interface DetectedUpdate {
    /** Bazaar's latest version (available.version). */
    latestVersion: string;
    /** Kernel-scanned installed version (installed.version). */
    currentVersion: string;
    /** New version requires a newer SiYuan / incompatible platform. */
    disallowUpdate: boolean;
}

/**
 * Parses the response of /api/bazaar/getUpdatedPackage: the kernel lists only
 * packages whose installed semver is lower than the online semver.
 */
export function parseUpdatedPackage(
    data: unknown,
    packageName: string = UPDATE_PACKAGE_NAME
): DetectedUpdate | null {
    if (data === null || typeof data !== "object") {
        return null;
    }
    const plugins = (data as { plugins?: unknown }).plugins;
    if (!Array.isArray(plugins)) {
        return null;
    }
    const hit = plugins.find((entry) => {
        if (entry === null || typeof entry !== "object") {
            return false;
        }
        const record = entry as { installed?: { name?: unknown }; available?: { name?: unknown } };
        return record.installed?.name === packageName && record.available?.name === packageName;
    }) as
        | {
              installed?: { version?: unknown };
              available?: { version?: unknown; disallowUpdate?: unknown };
          }
        | undefined;
    if (hit === undefined) {
        return null;
    }
    const latest = typeof hit.available?.version === "string" ? hit.available.version.trim() : "";
    const current = typeof hit.installed?.version === "string" ? hit.installed.version.trim() : "";
    if (latest === "" || current === "") {
        return null;
    }
    return {
        latestVersion: latest,
        currentVersion: current,
        disallowUpdate: hit.available?.disallowUpdate === true
    };
}

/**
 * Preferred detection call: /api/bazaar/getUpdatedPackage lists only plugins
 * with an update and returns code 1 (without a kernel toast) when offline.
 */
export async function detectAvailableUpdate(
    transport: UpdateTransport,
    frontend: string,
    packageName: string = UPDATE_PACKAGE_NAME
): Promise<DetectedUpdate | null> {
    const data = await transport("/api/bazaar/getUpdatedPackage", { frontend });
    return parseUpdatedPackage(data, packageName);
}

/** Asks the kernel to download and install the bazaar's latest package. */
export async function requestPluginUpdate(
    transport: UpdateTransport,
    frontend: string,
    packageName: string = UPDATE_PACKAGE_NAME
): Promise<void> {
    await transport("/api/bazaar/updateBazaarPackage", {
        packageType: "plugins",
        packageName,
        frontend,
        keyword: packageName
    });
}

/** Shortens a kernel/network failure reason for the toast (<= 60 chars). */
export function truncateUpdateReason(reason: string, max: number = UPDATE_REASON_MAX_LENGTH): string {
    const flat = (reason ?? "").replace(/\s+/g, " ").trim();
    if (flat === "") {
        return "";
    }
    const chars = Array.from(flat);
    return chars.length <= max ? flat : chars.slice(0, max).join("");
}

// ---- Throttle cache ----

export interface UpdateCache {
    /** Epoch ms of the last check attempt (success or failure). */
    checkedAt: number;
    /** Last successfully fetched latest version ("" when unknown). */
    latest: string;
    /** Version already updated to in this browser (never offered again). */
    handledVersion?: string;
}

export interface CacheStorage {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem?(key: string): void;
}

function defaultStorage(): CacheStorage | null {
    try {
        return typeof localStorage !== "undefined" ? localStorage : null;
    } catch {
        return null;
    }
}

// ---- Controller ----

export interface PluginUpdateControllerOptions {
    /** Build-time version fallback; live checks use the kernel's installed.version. */
    currentVersion: string;
    frontend: string;
    transport?: UpdateTransport;
    now?: () => Date;
    ttlMs?: number;
    cacheKey?: string;
    /** Pass null to disable persistence (tests). */
    storage?: CacheStorage | null;
    packageName?: string;
}

export interface PluginUpdateController {
    subscribe: Readable<PluginUpdateState>["subscribe"];
    getState(): PluginUpdateState;
    /**
     * Automatic check when the panel opens: within the 30-minute TTL the
     * cached latest version decides without a request; failures stay silent.
     */
    check(): Promise<void>;
    /** Runs the kernel update; resolves true on success. */
    update(): Promise<boolean>;
    /**
     * Returns and clears the success marker written by the previous plugin
     * instance (the kernel reloads the plugin right after a successful
     * update, so the reloaded instance shows the success toast once).
     */
    consumeSuccessNotice(): string | null;
}

function errorText(error: unknown): string {
    if (error instanceof Error) {
        return error.message;
    }
    if (error !== null && typeof error === "object" && "msg" in error) {
        return String((error as { msg?: unknown }).msg ?? "");
    }
    return String(error ?? "");
}

export function createPluginUpdateController(options: PluginUpdateControllerOptions): PluginUpdateController {
    const transport = options.transport ?? kernelTransport;
    const frontend = options.frontend;
    const packageName = options.packageName ?? UPDATE_PACKAGE_NAME;
    const ttlMs = options.ttlMs ?? UPDATE_CHECK_TTL_MS;
    const cacheKey = options.cacheKey ?? UPDATE_CACHE_KEY;
    const storage = options.storage === undefined ? defaultStorage() : options.storage;
    const now = options.now ?? (() => new Date());

    const store = writable<PluginUpdateState>(initialUpdateState(options.currentVersion));
    let state = initialUpdateState(options.currentVersion);
    let checkInFlight: Promise<void> | null = null;
    let handledVersion = "";

    const publish = (next: PluginUpdateState): void => {
        state = next;
        store.set(state);
    };

    const readCache = (): UpdateCache | null => {
        if (storage === null) {
            return null;
        }
        try {
            const raw = storage.getItem(cacheKey);
            if (raw === null || raw === "") {
                return null;
            }
            const parsed = JSON.parse(raw) as Partial<UpdateCache> | null;
            if (parsed === null || typeof parsed !== "object") {
                return null;
            }
            const checkedAt = typeof parsed.checkedAt === "number" && Number.isFinite(parsed.checkedAt) ? parsed.checkedAt : NaN;
            if (Number.isNaN(checkedAt)) {
                return null;
            }
            return {
                checkedAt,
                latest: typeof parsed.latest === "string" ? parsed.latest : "",
                handledVersion: typeof parsed.handledVersion === "string" ? parsed.handledVersion : ""
            };
        } catch {
            return null;
        }
    };

    const writeCache = (cache: UpdateCache): void => {
        if (storage === null) {
            return;
        }
        try {
            // Keep the public shape {checkedAt, latest}; handledVersion is only
            // added once a version was actually updated to.
            const payload: UpdateCache =
                cache.handledVersion && cache.handledVersion !== ""
                    ? { checkedAt: cache.checkedAt, latest: cache.latest, handledVersion: cache.handledVersion }
                    : { checkedAt: cache.checkedAt, latest: cache.latest };
            storage.setItem(cacheKey, JSON.stringify(payload));
        } catch {
            // Storage unavailable/full: fall back to no cache.
        }
    };

    const clearKey = (key: string): void => {
        if (storage === null) {
            return;
        }
        try {
            if (typeof storage.removeItem === "function") {
                storage.removeItem(key);
            } else {
                storage.setItem(key, "");
            }
        } catch {
            // ignore
        }
    };

    const initialCache = readCache();
    if (initialCache?.handledVersion) {
        handledVersion = initialCache.handledVersion;
    }

    const applyLatest = (latest: string, checkedAtMs: number, handled: string, kernelCurrent?: string): void => {
        const current = kernelCurrent !== undefined && kernelCurrent !== "" ? kernelCurrent : state.currentVersion;
        const offer =
            latest !== "" && isNewerVersion(latest, current) && (handled === "" || isNewerVersion(latest, handled));
        publish({
            ...state,
            currentVersion: current,
            phase: offer ? "available" : "idle",
            latestVersion: offer ? latest : "",
            error: "",
            lastCheckedAt: new Date(checkedAtMs).toISOString()
        });
    };

    const runCheck = async (): Promise<void> => {
        if (checkInFlight !== null) {
            return checkInFlight;
        }
        if (state.phase === "updating") {
            return;
        }
        const startedMs = now().getTime();
        const cached = readCache();
        if (cached !== null && startedMs - cached.checkedAt >= 0 && startedMs - cached.checkedAt < ttlMs) {
            // Cached hit: the cache does not store disallowUpdate, so it is
            // treated as not disallowed until the next real check corrects it.
            applyLatest(cached.latest, cached.checkedAt, cached.handledVersion || handledVersion);
            return;
        }

        const previous = state;
        const keepVisible = previous.phase === "available" || previous.phase === "failed";
        if (!keepVisible) {
            publish({ ...state, phase: "checking", error: "" });
        }
        checkInFlight = (async () => {
            try {
                const detected = await detectAvailableUpdate(transport, frontend, packageName);
                const checkedMs = now().getTime();
                const baseHandled = cached?.handledVersion || handledVersion;
                if (
                    detected === null ||
                    detected.disallowUpdate ||
                    !isNewerVersion(detected.latestVersion, detected.currentVersion)
                ) {
                    // No update, not listed yet, or the new version cannot be
                    // installed on this SiYuan (disallowUpdate): stay hidden.
                    // Record the attempt so the TTL applies.
                    writeCache({
                        checkedAt: checkedMs,
                        latest: "",
                        handledVersion: baseHandled
                    });
                    publish({
                        ...state,
                        currentVersion: detected?.currentVersion ?? previous.currentVersion,
                        phase: "idle",
                        latestVersion: "",
                        error: "",
                        lastCheckedAt: new Date(checkedMs).toISOString()
                    });
                    return;
                }
                writeCache({ checkedAt: checkedMs, latest: detected.latestVersion, handledVersion: baseHandled });
                applyLatest(detected.latestVersion, checkedMs, baseHandled, detected.currentVersion);
            } catch {
                // Offline / kernel error (code 1): silent, no toast, no latest.
                const failedMs = now().getTime();
                writeCache({
                    checkedAt: failedMs,
                    latest: cached?.latest ?? "",
                    handledVersion: cached?.handledVersion || handledVersion
                });
                publish(keepVisible ? previous : { ...previous, phase: "idle" });
            }
        })();
        try {
            await checkInFlight;
        } finally {
            checkInFlight = null;
        }
    };

    return {
        subscribe: store.subscribe,

        getState(): PluginUpdateState {
            return state;
        },

        check(): Promise<void> {
            return runCheck();
        },

        async update(): Promise<boolean> {
            if (state.phase !== "available" && state.phase !== "failed") {
                return false;
            }
            const target = state.latestVersion;
            publish({ ...state, phase: "updating", error: "" });
            try {
                await requestPluginUpdate(transport, frontend, packageName);
                handledVersion = target;
                const completedMs = now().getTime();
                writeCache({
                    checkedAt: completedMs,
                    latest: target,
                    handledVersion: target
                });
                // The kernel reloads the plugin right after a successful
                // update; leave a marker so the reloaded instance shows the
                // success toast exactly once.
                if (storage !== null) {
                    try {
                        storage.setItem(
                            UPDATE_SUCCESS_KEY,
                            JSON.stringify({ version: target, at: new Date(completedMs).toISOString() })
                        );
                    } catch {
                        // ignore storage failures
                    }
                }
                // Hidden: the updated version is never offered again.
                publish({ ...state, phase: "idle", latestVersion: "", error: "" });
                return true;
            } catch (error) {
                publish({ ...state, phase: "failed", error: errorText(error) });
                return false;
            }
        },

        consumeSuccessNotice(): string | null {
            if (storage === null) {
                return null;
            }
            try {
                const raw = storage.getItem(UPDATE_SUCCESS_KEY);
                if (raw === null || raw === "") {
                    return null;
                }
                clearKey(UPDATE_SUCCESS_KEY);
                let version = "";
                try {
                    const parsed = JSON.parse(raw) as { version?: unknown };
                    version = typeof parsed.version === "string" ? parsed.version : "";
                } catch {
                    version = raw.trim();
                }
                return version === "" ? null : version;
            } catch {
                return null;
            }
        }
    };
}
