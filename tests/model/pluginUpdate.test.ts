import { readFileSync } from "node:fs";
import { get } from "svelte/store";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The plugin entry / default transport import `fetchSyncPost` from "siyuan";
// vitest aliases "siyuan" to tests/stubs/siyuan.ts, and here we replace it with
// a spy so the default kernel transport (envelope unwrap + error mapping) can
// be exercised as well.
const hoisted = vi.hoisted(() => ({ fetchSyncPost: vi.fn() }));
vi.mock("siyuan", () => ({ fetchSyncPost: hoisted.fetchSyncPost }));

import {
    UPDATE_CACHE_KEY,
    UPDATE_CHECK_TTL_MS,
    UPDATE_PACKAGE_NAME,
    UPDATE_REASON_MAX_LENGTH,
    UPDATE_SUCCESS_KEY,
    compareVersions,
    createPluginUpdateController,
    detectAvailableUpdate,
    initialUpdateState,
    isNewerVersion,
    parseUpdatedPackage,
    parseVersion,
    requestPluginUpdate,
    truncateUpdateReason,
    type CacheStorage,
    type UpdateTransport
} from "@/model/pluginUpdate";
import { PLUGIN_VERSION } from "@/version";

// ---- v1.13 §22.4 C 更新检测与提醒 (AC-331–AC-336) ----
// Controller group ported from the verified daily-todo-kanban tests, adapted
// to this plugin (package ddd-drawio, siyuan-uml-ddd-update-* keys).

describe("update constants and version constant (§22.4.2)", () => {
    it("uses the ddd-drawio bounded context name, keys and TTL", () => {
        expect(UPDATE_PACKAGE_NAME).toBe("ddd-drawio");
        expect(UPDATE_CHECK_TTL_MS).toBe(30 * 60 * 1000);
        expect(UPDATE_CACHE_KEY).toBe("siyuan-uml-ddd-update-check-v1");
        expect(UPDATE_SUCCESS_KEY).toBe("siyuan-uml-ddd-update-success-v1");
        expect(UPDATE_REASON_MAX_LENGTH).toBe(60);
    });

    it("uses the injected __APP_VERSION__ and falls back to 0.0.0 when vitest does not inject it", () => {
        // vitest.config.ts does not define __APP_VERSION__ → the typeof guard wins.
        expect(PLUGIN_VERSION).toBe("0.0.0");
        const versionSource = readFileSync("src/version.ts", "utf8");
        expect(versionSource).toContain("__APP_VERSION__");
        expect(versionSource).toContain('"0.0.0"');
    });

    it("vite.config.ts defines __APP_VERSION__ from package.json.version", () => {
        const viteConfig = readFileSync("vite.config.ts", "utf8");
        expect(viteConfig).toContain('readFileSync(resolve(import.meta.dirname, "package.json")');
        expect(viteConfig).toMatch(/__APP_VERSION__:\s*JSON\.stringify\(pkg\.version\)/);
        const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
        expect(pkg.version).toBe("0.11.0");
    });
});

describe("version comparison", () => {
    it("parses plain, v-prefixed, partial and prerelease versions", () => {
        expect(parseVersion("0.9.0")).toEqual({ core: [0, 9, 0], pre: "" });
        expect(parseVersion("v1.5")).toEqual({ core: [1, 5, 0], pre: "" });
        expect(parseVersion("1")).toEqual({ core: [1, 0, 0], pre: "" });
        expect(parseVersion("0.9.0-beta.1")).toEqual({ core: [0, 9, 0], pre: "beta.1" });
        expect(parseVersion("0.9.0+build.9")).toEqual({ core: [0, 9, 0], pre: "" });
        expect(parseVersion("")).toBeNull();
        expect(parseVersion("latest")).toBeNull();
        expect(parseVersion("1.5.x")).toBeNull();
    });

    it("orders versions numerically, including multi-digit segments", () => {
        expect(compareVersions("0.9.1", "0.9.0")).toBe(1);
        expect(compareVersions("0.9.0", "0.9.1")).toBe(-1);
        expect(compareVersions("0.9.0", "0.9.0")).toBe(0);
        expect(compareVersions("v0.9.0", "0.9.0")).toBe(0);
        expect(compareVersions("0.9.10", "0.9.7")).toBe(1);
        expect(compareVersions("0.10.0", "0.9.99")).toBe(1);
        expect(compareVersions("2.0.0", "1.99.99")).toBe(1);
        // pre-release sorts below the matching release
        expect(compareVersions("0.9.0-rc.1", "0.9.0")).toBe(-1);
        expect(compareVersions("0.9.0", "0.9.0-rc.1")).toBe(1);
        expect(compareVersions("bad", "0.9.0")).toBeNull();
    });

    it("only reports an update for a strictly newer valid version (illegal versions are never an update)", () => {
        expect(isNewerVersion("0.9.1", "0.9.0")).toBe(true);
        expect(isNewerVersion("0.9.10", "0.9.7")).toBe(true);
        expect(isNewerVersion("0.9.0", "0.9.0")).toBe(false);
        expect(isNewerVersion("0.8.1", "0.9.0")).toBe(false);
        expect(isNewerVersion("0.9.0-rc.1", "0.9.0")).toBe(false);
        expect(isNewerVersion("not-a-version", "0.9.0")).toBe(false);
        expect(isNewerVersion("0.9.1", "not-a-version")).toBe(false);
    });
});

describe("truncateUpdateReason", () => {
    it("collapses whitespace, trims and keeps short reasons intact", () => {
        expect(truncateUpdateReason("  network   timeout \n")).toBe("network timeout");
        expect(truncateUpdateReason("")).toBe("");
        expect(truncateUpdateReason("   ")).toBe("");
    });

    it("caps long reasons at 60 characters", () => {
        const long = "失".repeat(80);
        const result = truncateUpdateReason(long);
        expect(Array.from(result)).toHaveLength(UPDATE_REASON_MAX_LENGTH);
        expect(result).toBe("失".repeat(60));
    });
});

describe("getUpdatedBounded Context parsing", () => {
    const hit = {
        installed: { name: UPDATE_PACKAGE_NAME, version: "0.8.1", disallowUpdate: false },
        available: { name: UPDATE_PACKAGE_NAME, version: "0.9.0", disallowUpdate: false }
    };

    it("extracts a matching outdated plugin with its kernel versions", () => {
        expect(parseUpdatedPackage({ plugins: [hit], widgets: [], icons: [] })).toEqual({
            latestVersion: "0.9.0",
            currentVersion: "0.8.1",
            disallowUpdate: false
        });
    });

    it("reports disallowUpdate from the available entry", () => {
        const blocked = { ...hit, available: { ...hit.available, disallowUpdate: true } };
        expect(parseUpdatedPackage({ plugins: [blocked] })?.disallowUpdate).toBe(true);
    });

    it("ignores other bounded contexts and malformed payloads", () => {
        expect(parseUpdatedPackage({ plugins: [] })).toBeNull();
        expect(
            parseUpdatedPackage({ plugins: [{ installed: { name: "other" }, available: { name: "other", version: "2.0.0" } }] })
        ).toBeNull();
        expect(
            parseUpdatedPackage({
                plugins: [{ installed: { name: UPDATE_PACKAGE_NAME, version: "0.8.1" }, available: { name: UPDATE_PACKAGE_NAME } }]
            })
        ).toBeNull();
        expect(parseUpdatedPackage({ plugins: [null] })).toBeNull();
        expect(parseUpdatedPackage(null)).toBeNull();
        expect(parseUpdatedPackage({})).toBeNull();
        expect(parseUpdatedPackage([])).toBeNull();
    });

    it("queries getUpdatedBounded Context with only the frontend", async () => {
        const transport = vi.fn().mockResolvedValue({ plugins: [hit] });
        const detected = await detectAvailableUpdate(transport, "desktop");
        expect(detected).toEqual({ latestVersion: "0.9.0", currentVersion: "0.8.1", disallowUpdate: false });
        expect(transport).toHaveBeenCalledWith("/api/bazaar/getUpdatedPackage", { frontend: "desktop" });
    });
});

describe("update transport call", () => {
    it("sends the exact updateBazaarBounded Context payload including keyword", async () => {
        const transport = vi.fn().mockResolvedValue(null);
        await requestPluginUpdate(transport, "desktop");
        expect(transport).toHaveBeenCalledWith("/api/bazaar/updateBazaarPackage", {
            packageType: "plugins",
            packageName: UPDATE_PACKAGE_NAME,
            frontend: "desktop",
            keyword: UPDATE_PACKAGE_NAME
        });
    });

    it("sends the exact updateBazaarBounded Context payload for the other desktop frontends", async () => {
        const transport = vi.fn().mockResolvedValue(null);
        await requestPluginUpdate(transport, "browser-desktop");
        expect(transport).toHaveBeenCalledWith("/api/bazaar/updateBazaarPackage", {
            packageType: "plugins",
            packageName: "ddd-drawio",
            frontend: "browser-desktop",
            keyword: "ddd-drawio"
        });
    });
});

type TestTransport = UpdateTransport & { calls: Array<{ url: string; body?: Record<string, unknown> }> };

function updatedPackage(current = "0.8.1", latest = "0.9.0", disallowUpdate = false) {
    return {
        plugins: [
            {
                installed: { name: UPDATE_PACKAGE_NAME, version: current, disallowUpdate: false },
                available: { name: UPDATE_PACKAGE_NAME, version: latest, disallowUpdate }
            }
        ]
    };
}

function makeTransport(
    handlers: {
        check?: () => Promise<unknown>;
        update?: () => Promise<unknown>;
    } = {}
): TestTransport {
    const calls: Array<{ url: string; body?: Record<string, unknown> }> = [];
    const transport = (async (url: string, body?: Record<string, unknown>) => {
        calls.push({ url, body });
        if (url === "/api/bazaar/getUpdatedPackage") {
            return handlers.check ? handlers.check() : updatedPackage();
        }
        if (url === "/api/bazaar/updateBazaarPackage") {
            return handlers.update ? handlers.update() : null;
        }
        throw new Error(`unexpected url ${url}`);
    }) as TestTransport;
    transport.calls = calls;
    return transport;
}

function memoryStorage(initial: Record<string, string> = {}): CacheStorage & { store: Record<string, string> } {
    const store = { ...initial };
    return {
        store,
        getItem(key: string) {
            return key in store ? store[key] : null;
        },
        setItem(key: string, value: string) {
            store[key] = value;
        },
        removeItem(key: string) {
            delete store[key];
        }
    };
}

function clock(start = "2026-12-21T11:10:00.000Z"): { now: () => Date; advance: (ms: number) => void } {
    let current = new Date(start).getTime();
    return {
        now: () => new Date(current),
        advance: (ms: number) => {
            current += ms;
        }
    };
}

describe("plugin update controller", () => {
    beforeEach(() => {
        hoisted.fetchSyncPost.mockReset();
    });

    it("starts idle and hidden with the build version fallback", () => {
        const controller = createPluginUpdateController({
            currentVersion: "0.9.0",
            frontend: "desktop",
            transport: makeTransport(),
            storage: null
        });
        expect(get(controller)).toEqual({
            phase: "idle",
            currentVersion: "0.9.0",
            latestVersion: "",
            error: "",
            lastCheckedAt: ""
        });
        expect(initialUpdateState("0.9.0").phase).toBe("idle");
    });

    it("moves to available using the kernel-reported versions and writes the {checkedAt, latest} cache", async () => {
        const c = clock();
        const storage = memoryStorage();
        const transport = makeTransport({ check: async () => updatedPackage("0.8.1", "0.9.0") });
        const controller = createPluginUpdateController({
            // Build constant may differ from the kernel-scanned manifest.
            currentVersion: "0.1.0-test",
            frontend: "desktop",
            transport,
            now: c.now,
            storage
        });
        await controller.check();
        expect(get(controller)).toEqual({
            phase: "available",
            currentVersion: "0.8.1",
            latestVersion: "0.9.0",
            error: "",
            lastCheckedAt: "2026-12-21T11:10:00.000Z"
        });
        expect(transport.calls).toEqual([{ url: "/api/bazaar/getUpdatedPackage", body: { frontend: "desktop" } }]);
        expect(JSON.parse(storage.store[UPDATE_CACHE_KEY])).toEqual({
            checkedAt: new Date("2026-12-21T11:10:00.000Z").getTime(),
            latest: "0.9.0"
        });
    });

    it("stays idle when the kernel reports no outdated bounded context", async () => {
        const controller = createPluginUpdateController({
            currentVersion: "0.9.0",
            frontend: "desktop",
            transport: makeTransport({ check: async () => ({ plugins: [], widgets: [] }) }),
            storage: null
        });
        await controller.check();
        expect(get(controller).phase).toBe("idle");
        expect(get(controller).latestVersion).toBe("");
        expect(get(controller).lastCheckedAt).not.toBe("");
    });

    it("hides the pill when disallowUpdate is true (new version needs a newer SiYuan)", async () => {
        const controller = createPluginUpdateController({
            currentVersion: "0.9.0",
            frontend: "desktop",
            transport: makeTransport({ check: async () => updatedPackage("0.9.0", "0.9.1", true) }),
            storage: memoryStorage()
        });
        await controller.check();
        expect(get(controller).phase).toBe("idle");
        expect(get(controller).latestVersion).toBe("");
    });

    it("fails silently when the kernel is offline and records the attempt", async () => {
        const c = clock();
        const storage = memoryStorage();
        const transport = makeTransport({
            check: async () => {
                throw new Error("bazaar is offline");
            }
        });
        const controller = createPluginUpdateController({
            currentVersion: "0.9.0",
            frontend: "desktop",
            transport,
            now: c.now,
            storage
        });
        await controller.check();
        let state = get(controller);
        expect(state.phase).toBe("idle");
        expect(state.error).toBe("");
        expect(state.lastCheckedAt).toBe("");
        expect(JSON.parse(storage.store[UPDATE_CACHE_KEY])).toMatchObject({
            checkedAt: new Date("2026-12-21T11:10:00.000Z").getTime(),
            latest: ""
        });

        // Within the TTL a failed attempt is cached too: no second request.
        await controller.check();
        expect(transport.calls).toHaveLength(1);
        state = get(controller);
        expect(state.phase).toBe("idle");

        c.advance(UPDATE_CHECK_TTL_MS);
        await controller.check();
        expect(transport.calls).toHaveLength(2);
    });

    it("reuses the cached latest version within the 30-minute TTL without requesting", async () => {
        const c = clock();
        const storage = memoryStorage();
        const transport = makeTransport({ check: async () => updatedPackage("0.9.0", "0.9.1") });
        const controller = createPluginUpdateController({
            currentVersion: "0.9.0",
            frontend: "desktop",
            transport,
            now: c.now,
            storage
        });
        await controller.check();
        expect(transport.calls).toHaveLength(1);

        c.advance(10 * 60 * 1000);
        await controller.check();
        expect(transport.calls).toHaveLength(1);
        expect(get(controller).phase).toBe("available");
        expect(get(controller).latestVersion).toBe("0.9.1");

        // A fresh controller (panel reopened within the TTL) uses the cache too.
        const reopened = createPluginUpdateController({
            currentVersion: "0.9.0",
            frontend: "desktop",
            transport,
            now: c.now,
            storage
        });
        await reopened.check();
        expect(transport.calls).toHaveLength(1);
        expect(get(reopened).phase).toBe("available");

        c.advance(UPDATE_CHECK_TTL_MS);
        await controller.check();
        expect(transport.calls).toHaveLength(2);
    });

    it("applies a cached hit as not disallowed (cache holds no disallow flag) and corrects on the next real check", async () => {
        const c = clock();
        const storage = memoryStorage({
            [UPDATE_CACHE_KEY]: JSON.stringify({ checkedAt: new Date("2026-12-21T11:10:00.000Z").getTime(), latest: "0.9.1" })
        });
        const transport = makeTransport({ check: async () => updatedPackage("0.9.0", "0.9.1", true) });
        const controller = createPluginUpdateController({
            currentVersion: "0.9.0",
            frontend: "desktop",
            transport,
            now: c.now,
            storage
        });
        await controller.check();
        expect(transport.calls).toHaveLength(0);
        expect(get(controller).phase).toBe("available");
        expect(get(controller).latestVersion).toBe("0.9.1");

        c.advance(UPDATE_CHECK_TTL_MS);
        await controller.check();
        expect(transport.calls).toHaveLength(1);
        expect(get(controller).phase).toBe("idle");
    });

    it("keeps a shown update when a later check fails", async () => {
        const c = clock();
        let fail = false;
        const controller = createPluginUpdateController({
            currentVersion: "0.9.0",
            frontend: "desktop",
            transport: makeTransport({
                check: async () => {
                    if (fail) {
                        throw new Error("offline");
                    }
                    return updatedPackage();
                }
            }),
            now: c.now,
            storage: memoryStorage()
        });
        await controller.check();
        expect(get(controller).phase).toBe("available");
        fail = true;
        c.advance(UPDATE_CHECK_TTL_MS);
        await controller.check();
        expect(get(controller).phase).toBe("available");
        expect(get(controller).latestVersion).toBe("0.9.0");
    });

    it("deduplicates overlapping checks", async () => {
        const gate: { release?: () => void } = {};
        const transport = makeTransport({
            check: () =>
                new Promise((resolve) => {
                    gate.release = () => resolve(updatedPackage());
                })
        });
        const controller = createPluginUpdateController({
            currentVersion: "0.9.0",
            frontend: "desktop",
            transport,
            storage: null
        });
        const first = controller.check();
        const second = controller.check();
        expect(get(controller).phase).toBe("checking");
        gate.release?.();
        await Promise.all([first, second]);
        expect(transport.calls).toHaveLength(1);
        expect(get(controller).phase).toBe("available");
    });

    it("updates through the kernel, hides the pill, leaves a success marker and never re-offers that version", async () => {
        const c = clock();
        const storage = memoryStorage();
        const transport = makeTransport({
            check: async () => updatedPackage(),
            update: async () => null
        });
        const controller = createPluginUpdateController({
            currentVersion: "0.9.0",
            frontend: "desktop",
            transport,
            now: c.now,
            storage
        });
        await controller.check();
        expect(get(controller).latestVersion).toBe("0.9.0");
        expect(await controller.update()).toBe(true);
        expect(get(controller).phase).toBe("idle");
        expect(get(controller).latestVersion).toBe("");
        expect(transport.calls[1]).toEqual({
            url: "/api/bazaar/updateBazaarPackage",
            body: {
                packageType: "plugins",
                packageName: UPDATE_PACKAGE_NAME,
                frontend: "desktop",
                keyword: UPDATE_PACKAGE_NAME
            }
        });
        // Success marker for the reloaded plugin instance.
        expect(JSON.parse(storage.store[UPDATE_SUCCESS_KEY])).toMatchObject({ version: "0.9.0" });
        expect(JSON.parse(storage.store[UPDATE_CACHE_KEY])).toMatchObject({
            latest: "0.9.0",
            handledVersion: "0.9.0"
        });

        // After the TTL a new check still hides the handled version (same version is never offered again).
        c.advance(UPDATE_CHECK_TTL_MS);
        await controller.check();
        expect(get(controller).phase).toBe("idle");
        expect(get(controller).latestVersion).toBe("");

        // A fresh controller with the same storage remembers it was handled
        // and can consume the success notice exactly once.
        const reopened = createPluginUpdateController({
            currentVersion: "0.9.0",
            frontend: "desktop",
            transport,
            now: c.now,
            storage
        });
        expect(reopened.consumeSuccessNotice()).toBe("0.9.0");
        expect(reopened.consumeSuccessNotice()).toBeNull();
        expect(storage.store[UPDATE_SUCCESS_KEY]).toBeUndefined();
        await reopened.check();
        expect(get(reopened).phase).toBe("idle");
    });

    it("surfaces an update failure with the kernel message and allows a retry", async () => {
        let attempts = 0;
        const transport = makeTransport({
            check: async () => updatedPackage(),
            update: async () => {
                attempts += 1;
                if (attempts === 1) {
                    throw new Error("marketplace bounded context update not allowed");
                }
                return null;
            }
        });
        const controller = createPluginUpdateController({
            currentVersion: "0.9.0",
            frontend: "desktop",
            transport,
            storage: memoryStorage()
        });
        await controller.check();
        expect(await controller.update()).toBe(false);
        let state = get(controller);
        expect(state.phase).toBe("failed");
        expect(state.error).toContain("not allowed");
        expect(state.latestVersion).toBe("0.9.0");

        expect(await controller.update()).toBe(true);
        state = get(controller);
        expect(state.phase).toBe("idle");
        expect(state.error).toBe("");
        expect(state.latestVersion).toBe("");
        expect(attempts).toBe(2);
    });

    it("ignores update() when no update is offered and while already updating", async () => {
        const gate: { release?: () => void } = {};
        let updateCalls = 0;
        const transport = makeTransport({
            check: async () => updatedPackage(),
            update: () => {
                updateCalls += 1;
                return new Promise((resolve) => {
                    gate.release = () => resolve(null);
                });
            }
        });
        const controller = createPluginUpdateController({
            currentVersion: "0.9.0",
            frontend: "desktop",
            transport,
            storage: null
        });
        expect(await controller.update()).toBe(false);
        await controller.check();
        const pending = controller.update();
        expect(get(controller).phase).toBe("updating");
        expect(await controller.update()).toBe(false);
        expect(updateCalls).toBe(1);
        gate.release?.();
        expect(await pending).toBe(true);
    });

    it("does not start a check while an update is in flight", async () => {
        const gate: { release?: () => void } = {};
        const transport = makeTransport({
            check: async () => updatedPackage(),
            update: () =>
                new Promise((resolve) => {
                    gate.release = () => resolve(null);
                })
        });
        const controller = createPluginUpdateController({
            currentVersion: "0.9.0",
            frontend: "desktop",
            transport,
            storage: null
        });
        await controller.check();
        const pending = controller.update();
        await controller.check();
        expect(transport.calls.filter((call) => call.url === "/api/bazaar/getUpdatedPackage")).toHaveLength(1);
        gate.release?.();
        expect(await pending).toBe(true);
    });

    it("passes the actual frontend value through (desktop-window / browser-desktop)", async () => {
        for (const frontend of ["desktop", "desktop-window", "browser-desktop"]) {
            const transport = makeTransport({ check: async () => updatedPackage() });
            const controller = createPluginUpdateController({
                currentVersion: "0.9.0",
                frontend,
                transport,
                storage: null
            });
            await controller.check();
            expect(transport.calls[0].body?.frontend).toBe(frontend);
            expect(transport.calls[0].url).toBe("/api/bazaar/getUpdatedPackage");
        }
    });

    it("tolerates corrupt cache content and throwing storage (no cache, no success notice, no error)", async () => {
        const broken = memoryStorage({ [UPDATE_CACHE_KEY]: "{not json" });
        const transport = makeTransport({ check: async () => updatedPackage() });
        const controller = createPluginUpdateController({
            currentVersion: "0.9.0",
            frontend: "desktop",
            transport,
            storage: broken
        });
        await controller.check();
        expect(get(controller).phase).toBe("available");

        const throwing: CacheStorage = {
            getItem() {
                throw new Error("denied");
            },
            setItem() {
                throw new Error("denied");
            },
            removeItem() {
                throw new Error("denied");
            }
        };
        const controller2 = createPluginUpdateController({
            currentVersion: "0.9.0",
            frontend: "desktop",
            transport,
            storage: throwing
        });
        await controller2.check();
        expect(get(controller2).phase).toBe("available");
        expect(controller2.consumeSuccessNotice()).toBeNull();
        // storage null → no cache: every check requests and no success notice.
        const transport3 = makeTransport({ check: async () => updatedPackage() });
        const controller3 = createPluginUpdateController({
            currentVersion: "0.9.0",
            frontend: "desktop",
            transport: transport3,
            storage: null
        });
        await controller3.check();
        await controller3.check();
        expect(transport3.calls).toHaveLength(2);
        expect(await controller3.update()).toBe(true);
        expect(controller3.consumeSuccessNotice()).toBeNull();
    });

    it("default kernel transport unwraps {code, msg, data}: code 0 → detected update", async () => {
        hoisted.fetchSyncPost.mockResolvedValue({ code: 0, msg: "", data: updatedPackage("0.8.1", "0.9.0") });
        const controller = createPluginUpdateController({
            currentVersion: "0.8.1",
            frontend: "desktop-window",
            storage: null
        });
        await controller.check();
        expect(hoisted.fetchSyncPost).toHaveBeenCalledWith("/api/bazaar/getUpdatedPackage", {
            frontend: "desktop-window"
        });
        expect(get(controller).phase).toBe("available");
        expect(get(controller).latestVersion).toBe("0.9.0");
    });

    it("default kernel transport: offline code 1 stays silent on check and maps msg to the failed reason on update", async () => {
        hoisted.fetchSyncPost.mockResolvedValue({ code: 0, msg: "", data: updatedPackage("0.8.1", "0.9.0") });
        const controller = createPluginUpdateController({
            currentVersion: "0.8.1",
            frontend: "desktop",
            storage: null
        });
        await controller.check();
        expect(get(controller).phase).toBe("available");

        hoisted.fetchSyncPost.mockResolvedValue({ code: 1, msg: "marketplace bounded context update not allowed", data: null });
        expect(await controller.update()).toBe(false);
        const state = get(controller);
        expect(state.phase).toBe("failed");
        expect(state.error).toBe("marketplace bounded context update not allowed");
        expect(hoisted.fetchSyncPost).toHaveBeenLastCalledWith("/api/bazaar/updateBazaarPackage", {
            packageType: "plugins",
            packageName: "ddd-drawio",
            frontend: "desktop",
            keyword: "ddd-drawio"
        });

        // Offline check (code 1) is swallowed: no throw, stays idle, no error.
        const offline = createPluginUpdateController({ currentVersion: "0.9.0", frontend: "desktop", storage: null });
        hoisted.fetchSyncPost.mockResolvedValue({ code: 1, msg: "bazaar is offline", data: null });
        await expect(offline.check()).resolves.toBeUndefined();
        expect(get(offline).phase).toBe("idle");
        expect(get(offline).error).toBe("");
    });
});
