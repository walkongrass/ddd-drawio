import { readFileSync } from "node:fs";
import { fireEvent, waitFor } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
    UPDATE_CACHE_KEY,
    UPDATE_PACKAGE_NAME,
    UPDATE_SUCCESS_KEY,
    createPluginUpdateController,
    type CacheStorage
} from "@/model/pluginUpdate";
import { createSampleModel } from "@/model/uml/sample";
import { byTestId, enMessages, mountPanel, queryByTestId, useZh, wait, zhMessages } from "./helpers";

// ---- v1.13 §22.4 C 更新检测与提醒 · ModelPanel 接线 (AC-331–AC-336) ----

const scss = readFileSync("src/index.scss", "utf8");

function updatedPackage(current = "0.9.0", latest = "0.9.1", disallowUpdate = false) {
    return {
        plugins: [
            {
                installed: { name: UPDATE_PACKAGE_NAME, version: current, disallowUpdate: false },
                available: { name: UPDATE_PACKAGE_NAME, version: latest, disallowUpdate }
            }
        ]
    };
}

function memoryStorage(initial: Record<string, string> = {}): CacheStorage & { store: Record<string, string> } {
    const store = { ...initial };
    return {
        store,
        getItem: (key: string) => (key in store ? store[key] : null),
        setItem: (key: string, value: string) => {
            store[key] = value;
        },
        removeItem: (key: string) => {
            delete store[key];
        }
    };
}

function makeController(
    options: {
        updateImpl?: () => Promise<unknown>;
        checkImpl?: () => Promise<unknown>;
        storage?: CacheStorage;
        currentVersion?: string;
        log?: string[];
        window?: number | null;
    } = {}
) {
    const storage = options.storage ?? memoryStorage();
    return createPluginUpdateController({
        currentVersion: options.currentVersion ?? "0.9.0",
        frontend: "desktop",
        now: () => new Date("2026-12-21T11:10:00.000Z"),
        ttlMs: options.window ?? 30 * 60 * 1000,
        storage,
        transport: async (url: string) => {
            options.log?.push(url);
            if (url === "/api/bazaar/getUpdatedPackage") {
                return options.checkImpl ? options.checkImpl() : updatedPackage();
            }
            return options.updateImpl ? options.updateImpl() : null;
        }
    });
}

function toastEl(container: HTMLElement): HTMLElement {
    return byTestId(container, "toast");
}

function toastText(container: HTMLElement): string {
    return (toastEl(container).textContent ?? "").trim();
}

afterEach(() => {
    vi.restoreAllMocks();
    useZh();
});

describe("ModelPanel update wiring — absent controller & silent paths", () => {
    it("without an update controller the panel renders no pill and the first top action stays 说明与口径", async () => {
        const { container } = await mountPanel({ model: createSampleModel() });
        expect(queryByTestId(container, "update-pill")).toBeNull();
        const actions = container.querySelector(".uml-top-actions") as HTMLElement;
        expect(actions.firstElementChild?.id).toBe("uml-btn-help");
        expect(actions.querySelector(".update-pill")).toBeNull();
    });

    it("stays hidden and silent when there is no update, when offline, or when disallowUpdate (no toast, no console error)", async () => {
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const cases = [
            makeController({ checkImpl: async () => ({ plugins: [], widgets: [] }) }),
            makeController({
                checkImpl: async () => {
                    throw new Error("bazaar is offline");
                }
            }),
            makeController({ checkImpl: async () => updatedPackage("0.9.0", "0.9.1", true) })
        ];
        for (const controller of cases) {
            const { container, unmount } = await mountPanel({ model: createSampleModel(), update: controller });
            await wait(20);
            expect(queryByTestId(container, "update-pill")).toBeNull();
            expect(toastText(container)).toBe("");
            unmount();
        }
        expect(errorSpy).not.toHaveBeenCalled();
    });

    it("ignores an illegal latest version from the bazaar (never offers an update)", async () => {
        const controller = makeController({ checkImpl: async () => updatedPackage("0.9.0", "latest") });
        const { container } = await mountPanel({ model: createSampleModel(), update: controller });
        await wait(20);
        expect(queryByTestId(container, "update-pill")).toBeNull();
    });
});

describe("ModelPanel update wiring — available pill", () => {
    it("checks silently on mount and shows the pill left of #uml-btn-help with hint title", async () => {
        const log: string[] = [];
        const controller = makeController({ log });
        const { container } = await mountPanel({ model: createSampleModel(), update: controller });
        await waitFor(() => expect(queryByTestId(container, "update-pill")).not.toBeNull());
        expect(log).toEqual(["/api/bazaar/getUpdatedPackage"]);

        const pill = byTestId(container, "update-pill") as HTMLButtonElement;
        expect(pill.dataset.state).toBe("available");
        expect(pill.textContent?.trim()).toBe("更新到 v0.9.1");
        expect(pill.title).toBe("更新到 v0.9.1（不会影响画布与工程数据）");
        // position: immediately left of 说明与口径 (first child of .uml-top-actions)
        const help = container.querySelector("#uml-btn-help") as HTMLElement;
        expect(pill.nextElementSibling).toBe(help);
        expect(pill.parentElement?.classList.contains("uml-top-actions")).toBe(true);
    });

    it("reopening within the 30-minute TTL reuses the cached update without a request", async () => {
        const log: string[] = [];
        const storage = memoryStorage({
            [UPDATE_CACHE_KEY]: JSON.stringify({ checkedAt: new Date("2026-12-21T11:10:00.000Z").getTime(), latest: "0.9.1" })
        });
        const controller = makeController({ log, storage });
        const { container } = await mountPanel({ model: createSampleModel(), update: controller });
        await waitFor(() => expect(queryByTestId(container, "update-pill")).not.toBeNull());
        expect(log).toEqual([]);
        expect(byTestId(container, "update-pill").textContent?.trim()).toBe("更新到 v0.9.1");
    });

    it("the pill lives inside .uml-topbar-shell, which the fullscreen canvas hides (AC-333)", async () => {
        const controller = makeController();
        const { container } = await mountPanel({ model: createSampleModel(), update: controller });
        await waitFor(() => expect(queryByTestId(container, "update-pill")).not.toBeNull());
        const pill = byTestId(container, "update-pill");
        expect(pill.closest(".uml-topbar-shell")).not.toBeNull();
        expect(scss).toMatch(/\.uml-model-panel\.uml-canvas-fs \.uml-topbar-shell[\s\S]*?display:\s*none;/);

        // Entering the fullscreen canvas adds the class; leaving removes it and the pill is still offered.
        await fireEvent.click(byTestId(container, "btn-canvas-fs"));
        await waitFor(() => expect(container.querySelector(".uml-model-panel")?.classList.contains("uml-canvas-fs")).toBe(true));
        expect(queryByTestId(container, "update-pill")).not.toBeNull();
        await fireEvent.click(byTestId(container, "btn-canvas-fs"));
        await waitFor(() => expect(container.querySelector(".uml-model-panel")?.classList.contains("uml-canvas-fs")).toBe(false));
        expect(byTestId(container, "update-pill").dataset.state).toBe("available");
    });
});

describe("ModelPanel update wiring — click, flush-before-update & states", () => {
    it("flushes pending edits before asking the kernel to update", async () => {
        const order: string[] = [];
        const controller = makeController({
            log: order,
            updateImpl: async () => {
                order.push("update");
                return null;
            }
        });
        const { container, store } = await mountPanel({ model: createSampleModel(), update: controller });
        await waitFor(() => expect(queryByTestId(container, "update-pill")).not.toBeNull());

        let releaseFlush: () => void = () => undefined;
        const flushSpy = vi.spyOn(store, "flush").mockImplementation(
            () =>
                new Promise<boolean>((resolve) => {
                    releaseFlush = () => {
                        order.push("flush");
                        resolve(true);
                    };
                })
        );

        await fireEvent.click(byTestId(container, "update-pill"));
        await wait(20);
        // flush is in flight: the update request has not been sent yet.
        expect(flushSpy).toHaveBeenCalledTimes(1);
        expect(order).not.toContain("update");
        releaseFlush();
        await waitFor(() => expect(order).toContain("update"));
        // flush completed strictly before the update request.
        expect(order).toEqual([
            "/api/bazaar/getUpdatedPackage",
            "flush",
            "/api/bazaar/updateBazaarPackage",
            "update"
        ]);
    });

    it("shows the updating state (disabled, aria-busy, spinner, 正在更新…) and ignores a second click", async () => {
        const gate: { release?: () => void } = {};
        let updateCalls = 0;
        const controller = makeController({
            updateImpl: () => {
                updateCalls += 1;
                return new Promise((resolve) => {
                    gate.release = () => resolve(null);
                });
            }
        });
        const { container } = await mountPanel({ model: createSampleModel(), update: controller });
        await waitFor(() => expect(queryByTestId(container, "update-pill")).not.toBeNull());
        await fireEvent.click(byTestId(container, "update-pill"));

        await waitFor(() => expect(byTestId(container, "update-pill").dataset.state).toBe("updating"));
        const pill = byTestId(container, "update-pill") as HTMLButtonElement;
        expect(pill.textContent?.trim()).toBe("正在更新…");
        expect(pill.disabled).toBe(true);
        expect(pill.getAttribute("aria-busy")).toBe("true");
        expect(container.querySelector(".update-spinner")).not.toBeNull();
        await fireEvent.click(pill);
        expect(updateCalls).toBe(1);

        gate.release?.();
        await waitFor(() => expect(queryByTestId(container, "update-pill")).toBeNull());
    });

    it("after a successful update leaves a marker and (old instance still alive) toasts 已更新到 v… once as role=status", async () => {
        const storage = memoryStorage();
        const controller = makeController({ storage, updateImpl: async () => null });
        const { container } = await mountPanel({ model: createSampleModel(), update: controller });
        await waitFor(() => expect(queryByTestId(container, "update-pill")).not.toBeNull());

        await fireEvent.click(byTestId(container, "update-pill"));
        await waitFor(() => expect(queryByTestId(container, "update-pill")).toBeNull());
        // marker written for the reloaded plugin instance
        expect(JSON.parse(storage.store[UPDATE_SUCCESS_KEY])).toMatchObject({ version: "0.9.1" });

        // The kernel normally reloads the plugin; if this old instance survives 1.5s it shows the toast once.
        await waitFor(() => expect(toastText(container)).toBe("已更新到 v0.9.1"), { timeout: 3000 });
        expect(toastEl(container).getAttribute("role")).toBe("status");
        expect(storage.store[UPDATE_SUCCESS_KEY]).toBeUndefined();
        // never offered again
        expect(controller.getState().phase).toBe("idle");
    });

    it("the reloaded panel consumes the success marker once on mount and toasts 已更新到 v…", async () => {
        const storage = memoryStorage({
            [UPDATE_SUCCESS_KEY]: JSON.stringify({ version: "0.9.1", at: "2026-12-21T11:10:00.000Z" })
        });
        const controller = makeController({
            storage,
            currentVersion: "0.9.1",
            checkImpl: async () => ({ plugins: [] })
        });
        const first = await mountPanel({ model: createSampleModel(), update: controller });
        await waitFor(() => expect(toastText(first.container)).toBe("已更新到 v0.9.1"));
        expect(toastEl(first.container).getAttribute("role")).toBe("status");
        expect(storage.store[UPDATE_SUCCESS_KEY]).toBeUndefined();
        first.unmount();

        // Second mount: the marker is gone → no repeated toast.
        const second = await mountPanel({ model: createSampleModel(), update: controller });
        await wait(30);
        expect(toastText(second.container)).toBe("");
        expect(queryByTestId(second.container, "update-pill")).toBeNull();
    });

    it("failed update: amber 重试更新 pill with aria-label/title and a ~5s toast carrying the kernel reason; retry succeeds", async () => {
        let attempts = 0;
        const storage = memoryStorage();
        const controller = makeController({
            storage,
            updateImpl: async () => {
                attempts += 1;
                if (attempts === 1) {
                    throw new Error("marketplace bounded context update not allowed");
                }
                return null;
            }
        });
        const { container, store } = await mountPanel({ model: createSampleModel(), update: controller });
        await waitFor(() => expect(queryByTestId(container, "update-pill")).not.toBeNull());
        const flushSpy = vi.spyOn(store, "flush");

        await fireEvent.click(byTestId(container, "update-pill"));
        await waitFor(() => expect(byTestId(container, "update-pill").dataset.state).toBe("failed"));
        const retry = byTestId(container, "update-pill") as HTMLButtonElement;
        expect(retry.textContent?.trim()).toBe("重试更新");
        expect(retry.classList.contains("is-failed")).toBe(true);
        expect(retry.getAttribute("aria-label")).toBe("重试更新到 v0.9.1");
        expect(retry.title).toBe("重试更新到 v0.9.1");
        expect(retry.disabled).toBe(false);
        await waitFor(() => expect(toastText(container)).toBe("更新到 v0.9.1 失败：marketplace bounded context update not allowed"));
        expect(toastEl(container).getAttribute("role")).toBe("status");
        expect(flushSpy).toHaveBeenCalledTimes(1);

        // Retry: flushes again first, then updates; success → pill gone, success toast.
        await fireEvent.click(retry);
        await waitFor(() => expect(attempts).toBe(2));
        await waitFor(() => expect(queryByTestId(container, "update-pill")).toBeNull());
        expect(flushSpy).toHaveBeenCalledTimes(2);
        await waitFor(() => expect(toastText(container)).toBe("已更新到 v0.9.1"), { timeout: 3000 });
    });

    it("truncates a long failure reason to 60 characters in the toast", async () => {
        const long = "失".repeat(80);
        const controller = makeController({
            updateImpl: async () => {
                throw new Error(long);
            }
        });
        const { container } = await mountPanel({ model: createSampleModel(), update: controller });
        await waitFor(() => expect(queryByTestId(container, "update-pill")).not.toBeNull());
        await fireEvent.click(byTestId(container, "update-pill"));
        await waitFor(() => expect(toastText(container)).toBe(`更新到 v0.9.1 失败：${"失".repeat(60)}`));
        expect(toastText(container)).not.toContain("失".repeat(61));
    });

    it("uses updateFailedNoReason when the failure carries no reason", async () => {
        const controller = makeController({
            updateImpl: async () => {
                throw new Error("");
            }
        });
        const { container } = await mountPanel({ model: createSampleModel(), update: controller });
        await waitFor(() => expect(queryByTestId(container, "update-pill")).not.toBeNull());
        await fireEvent.click(byTestId(container, "update-pill"));
        await waitFor(() => expect(toastText(container)).toBe("更新到 v0.9.1 失败，请稍后重试"));
        const pill = byTestId(container, "update-pill") as HTMLButtonElement;
        expect(pill.dataset.state).toBe("failed");
        expect(pill.textContent?.trim()).toBe("重试更新");
    });

    it("renders the English pill, hint and failure toast in the en_US UI", async () => {
        const controller = makeController({
            updateImpl: async () => {
                throw new Error("boom");
            }
        });
        const { container } = await mountPanel({ model: createSampleModel(), update: controller, lang: "en_US" });
        await waitFor(() => expect(queryByTestId(container, "update-pill")).not.toBeNull());
        const pill = byTestId(container, "update-pill") as HTMLButtonElement;
        expect(pill.textContent?.trim()).toBe("Update to v0.9.1");
        expect(pill.title).toBe("Update to v0.9.1 (your canvas and project data are unaffected)");
        await fireEvent.click(pill);
        await waitFor(() => expect(toastText(container)).toBe("Failed to update to v0.9.1: boom"));
        expect(byTestId(container, "update-pill").getAttribute("aria-label")).toBe("Retry updating to v0.9.1");
    });
});

describe("0.9.0 D4 i18n — 9 update keys with the exact §22.6.1 copy (AC-336)", () => {
    it("zh / en copy matches the frozen spec and placeholders stay aligned", () => {
        const zh: Record<string, string> = {
            updateRetry: "重试更新",
            updateTo: "更新到 v{version}",
            updateShort: "更新 v{version}",
            updateHint: "更新到 v{version}（不会影响画布与工程数据）",
            updateInProgress: "正在更新…",
            updateRetryAria: "重试更新到 v{version}",
            updateFailed: "更新到 v{version} 失败：{reason}",
            updateFailedNoReason: "更新到 v{version} 失败，请稍后重试",
            updateSuccess: "已更新到 v{version}"
        };
        const en: Record<string, string> = {
            updateRetry: "Retry update",
            updateTo: "Update to v{version}",
            updateShort: "Update v{version}",
            updateHint: "Update to v{version} (your canvas and project data are unaffected)",
            updateInProgress: "Updating…",
            updateRetryAria: "Retry updating to v{version}",
            updateFailed: "Failed to update to v{version}: {reason}",
            updateFailedNoReason: "Failed to update to v{version}; please try again later",
            updateSuccess: "Updated to v{version}"
        };
        for (const key of Object.keys(zh)) {
            expect(zhMessages[key], `zh ${key}`).toBe(zh[key]);
            expect(enMessages[key], `en ${key}`).toBe(en[key]);
        }
        expect(Object.keys(zhMessages)).toHaveLength(604);
        expect(Object.keys(enMessages)).toHaveLength(604);
    });
});
