import { get } from "svelte/store";
import { afterEach, describe, expect, it } from "vitest";
import type { ModelFile } from "@/model/ddd/types";
import { MODEL_FILE, type PluginLike } from "@/model/storage";
import { createModelStore, SAVE_DEBOUNCE_MS, type ModelStore } from "@/stores/modelStore";
import { validModel } from "../model/ddd/fixtures";

interface FakePlugin extends PluginLike {
    files: Record<string, unknown>;
    data: Record<string, unknown>;
    loadCalls: number;
    saveCalls: number;
    loadImpl: ((name: string) => Promise<unknown>) | null;
    saveImpl: ((name: string, content: unknown) => Promise<unknown>) | null;
}

function fakePlugin(files: Record<string, unknown> = {}): FakePlugin {
    const plugin: FakePlugin = {
        files,
        data: {},
        loadCalls: 0,
        saveCalls: 0,
        loadImpl: null,
        saveImpl: null,
        async loadData(name: string): Promise<unknown> {
            plugin.loadCalls += 1;
            if (plugin.loadImpl) {
                return plugin.loadImpl(name);
            }
            return structuredClone(plugin.files[name]);
        },
        async saveData(name: string, content: unknown): Promise<unknown> {
            plugin.saveCalls += 1;
            if (plugin.saveImpl) {
                return plugin.saveImpl(name, content);
            }
            plugin.files[name] = structuredClone(content);
            plugin.data[name] = structuredClone(content);
            return { code: 0, msg: "", data: null };
        }
    };
    return plugin;
}

function savedFile(model = validModel(), rev = 2, updatedAt = "2026-12-16T03:00:00.000Z"): ModelFile {
    return { schemaVersion: 1, rev, updatedAt, model };
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(condition: () => boolean, timeoutMs = 1500): Promise<void> {
    const started = Date.now();
    while (!condition()) {
        if (Date.now() - started > timeoutMs) {
            throw new Error("waitFor timed out");
        }
        await sleep(5);
    }
}

const stores: ModelStore[] = [];

function makeStore(plugin: FakePlugin, options: Parameters<typeof createModelStore>[1] = {}): ModelStore {
    const store = createModelStore(plugin, options);
    stores.push(store);
    return store;
}

afterEach(() => {
    while (stores.length > 0) {
        stores.pop()?.dispose();
    }
});

describe("modelStore — load", () => {
    it("starts with an empty model on first run", async () => {
        const plugin = fakePlugin();
        const store = makeStore(plugin);
        const result = await store.load();
        const state = get(store);
        expect(result?.status).toBe("empty");
        expect(state.loaded).toBe(true);
        expect(state.dirty).toBe(false);
        expect(state.error).toBe("");
        expect(state.file.model).toEqual({
            name: "",
            contexts: [],
            relationships: [],
            aggregates: [],
            domainServices: [],
            aggregateReferences: []
        });
    });

    it("loads an existing model.json and records savedAt", async () => {
        const plugin = fakePlugin({ [MODEL_FILE]: savedFile() });
        const store = makeStore(plugin);
        await store.load();
        const state = get(store);
        expect(state.file.model.name).toBe("电商订单系统");
        expect(state.file.rev).toBe(2);
        expect(state.savedAt).toBe("2026-12-16T03:00:00.000Z");
        expect(state.dirty).toBe(false);
    });

    it("reports a load failure in state.error and falls back to an empty model", async () => {
        const plugin = fakePlugin();
        plugin.loadImpl = async () => {
            throw { code: 410, msg: "plugin destroyed", data: null };
        };
        const store = makeStore(plugin);
        expect(await store.load()).toBeNull();
        const state = get(store);
        expect(state.loaded).toBe(true);
        expect(state.error).toContain("plugin destroyed");
        expect(state.file.model.name).toBe("");
    });

    it("reports the recovered warning of a corrupted file", async () => {
        const plugin = fakePlugin({ [MODEL_FILE]: "{broken" });
        const store = makeStore(plugin);
        await store.load();
        const state = get(store);
        expect(state.loadWarning).toContain("已重置为空模型");
        expect(state.file.model.name).toBe("");
    });
});

describe("modelStore — debounced autosave", () => {
    it("waits for the debounce window before writing and then clears dirty", async () => {
        const plugin = fakePlugin();
        const fixedNow = () => new Date("2026-12-16T04:05:00.000Z");
        const store = makeStore(plugin, { debounceMs: 20, now: fixedNow });
        await store.load();

        store.update((draft) => {
            draft.name = "电商订单系统";
        });
        expect(get(store).dirty).toBe(true);
        expect(plugin.saveCalls).toBe(0);

        await waitFor(() => plugin.saveCalls === 1);
        await waitFor(() => get(store).dirty === false);
        const state = get(store);
        const file = plugin.files[MODEL_FILE] as ModelFile;
        expect(file.model.name).toBe("电商订单系统");
        expect(file.rev).toBe(1);
        expect(file.updatedAt).toBe("2026-12-16T04:05:00.000Z");
        expect(state.savedAt).toBe("2026-12-16T04:05:00.000Z");
        expect(state.saving).toBe(false);
        expect(state.error).toBe("");
    });

    it("coalesces rapid edits into a single save carrying the latest model", async () => {
        const plugin = fakePlugin();
        const store = makeStore(plugin, { debounceMs: 25 });
        await store.load();
        store.update((draft) => {
            draft.name = "第一稿";
        });
        await sleep(5);
        store.update((draft) => {
            draft.name = "第二稿";
            draft.description = "最终描述";
        });
        await waitFor(() => plugin.saveCalls === 1 && get(store).dirty === false);
        expect(plugin.saveCalls).toBe(1);
        expect((plugin.files[MODEL_FILE] as ModelFile).model).toMatchObject({
            name: "第二稿",
            description: "最终描述"
        });
    });

    it("flush writes immediately and cancels the pending timer", async () => {
        const plugin = fakePlugin();
        const store = makeStore(plugin, { debounceMs: 5 });
        await store.load();
        store.update((draft) => {
            draft.name = "立即保存";
        });
        const ok = await store.flush();
        expect(ok).toBe(true);
        expect(plugin.saveCalls).toBe(1);
        await sleep(30);
        expect(plugin.saveCalls).toBe(1);
        expect(get(store).dirty).toBe(false);
    });

    it("default debounce is 600ms", () => {
        expect(SAVE_DEBOUNCE_MS).toBe(600);
    });

    it("persists edits across a reload (new store instance reading the same file)", async () => {
        const plugin = fakePlugin();
        const first = makeStore(plugin, { debounceMs: 10 });
        await first.load();
        first.update((draft) => {
            draft.name = "刷新后还在";
            draft.description = "描述也还在";
        });
        await first.flush();
        first.dispose();

        const second = makeStore(plugin);
        await second.load();
        const state = get(second);
        expect(state.file.model.name).toBe("刷新后还在");
        expect(state.file.model.description).toBe("描述也还在");
        expect(state.file.rev).toBe(1);
    });

    it("replaceModel marks dirty and schedules a save", async () => {
        const plugin = fakePlugin();
        const store = makeStore(plugin, { debounceMs: 15 });
        await store.load();
        store.replaceModel(validModel());
        expect(get(store).dirty).toBe(true);
        await waitFor(() => plugin.saveCalls === 1 && get(store).dirty === false);
        expect((plugin.files[MODEL_FILE] as ModelFile).model.name).toBe("电商订单系统");
    });

    it("dispose clears the pending debounce timer", async () => {
        const plugin = fakePlugin();
        const store = makeStore(plugin, { debounceMs: 15 });
        await store.load();
        store.update((draft) => {
            draft.name = "不会保存";
        });
        store.dispose();
        await sleep(40);
        expect(plugin.saveCalls).toBe(0);
    });
});

describe("modelStore — failure, conflict and concurrency", () => {
    it("keeps the model dirty and exposes the error when the kernel rejects the save", async () => {
        const plugin = fakePlugin();
        plugin.saveImpl = async () => ({ code: -1, msg: "disk full", data: null });
        const store = makeStore(plugin, { debounceMs: 10 });
        await store.load();
        store.update((draft) => {
            draft.name = "保存失败";
        });
        expect(await store.flush()).toBe(false);
        let state = get(store);
        expect(state.error).toContain("disk full");
        expect(state.dirty).toBe(true);
        expect(state.saving).toBe(false);
        expect(state.file.rev).toBe(0);

        // The disk recovers; the retained draft saves on the next flush.
        plugin.saveImpl = null;
        expect(await store.flush()).toBe(true);
        state = get(store);
        expect(state.error).toBe("");
        expect(state.dirty).toBe(false);
        expect(state.file.rev).toBe(1);
        expect((plugin.files[MODEL_FILE] as ModelFile).model.name).toBe("保存失败");
    });

    it("flags a newer rev on disk as a conflict and applies last-write-wins with rev + 1", async () => {
        const plugin = fakePlugin({ [MODEL_FILE]: savedFile(validModel(), 2) });
        const store = makeStore(plugin, { debounceMs: 10, now: () => new Date("2026-12-16T05:00:00.000Z") });
        await store.load();

        // Another window saves rev 5 in the meantime.
        plugin.files[MODEL_FILE] = savedFile(validModel(), 5);

        store.update((draft) => {
            draft.name = "本窗口覆盖";
        });
        expect(await store.flush()).toBe(true);
        const state = get(store);
        expect(state.conflict).toContain("其他窗口");
        expect(state.file.rev).toBe(6);
        expect((plugin.files[MODEL_FILE] as ModelFile).rev).toBe(6);
        expect((plugin.files[MODEL_FILE] as ModelFile).model.name).toBe("本窗口覆盖");
    });

    it("does not raise a conflict for ordinary sequential saves", async () => {
        const plugin = fakePlugin({ [MODEL_FILE]: savedFile(validModel(), 2) });
        const store = makeStore(plugin, { debounceMs: 10 });
        await store.load();
        store.update((draft) => {
            draft.name = "A";
        });
        await store.flush();
        store.update((draft) => {
            draft.name = "B";
        });
        await store.flush();
        const state = get(store);
        expect(state.conflict).toBe("");
        expect(state.file.rev).toBe(4);
    });

    it("serializes saves and keeps edits made during a slow save", async () => {
        const plugin = fakePlugin();
        const gate: { release?: () => void } = {};
        let firstStarted = false;
        let saveIndex = 0;
        plugin.saveImpl = async (name, content) => {
            saveIndex += 1;
            if (saveIndex === 1) {
                firstStarted = true;
                await new Promise<void>((resolve) => {
                    gate.release = resolve;
                });
            }
            plugin.files[name] = structuredClone(content);
            return { code: 0, msg: "", data: null };
        };

        const store = makeStore(plugin, { debounceMs: 15 });
        await store.load();
        store.update((draft) => {
            draft.name = "第一次";
        });
        const firstFlush = store.flush();
        await waitFor(() => firstStarted);

        // Edit arrives while the first save is still in flight.
        store.update((draft) => {
            draft.name = "第二次";
        });
        gate.release?.();
        expect(await firstFlush).toBe(true);
        // Still dirty because the newer edit was not part of the first write.
        expect(get(store).dirty).toBe(true);

        await waitFor(() => saveIndex === 2 && get(store).dirty === false);
        const file = plugin.files[MODEL_FILE] as ModelFile;
        expect(file.model.name).toBe("第二次");
        expect(file.rev).toBe(2);
    });
});

describe("modelStore — JSON backup", () => {
    it("exports the current file and imports a backup, saving immediately", async () => {
        const plugin = fakePlugin({ [MODEL_FILE]: savedFile(validModel(), 4) });
        const store = makeStore(plugin, { debounceMs: 10 });
        await store.load();

        const exported = store.exportJson();
        expect(JSON.parse(exported).model.name).toBe("电商订单系统");

        const backup = JSON.stringify({
            schemaVersion: 1,
            rev: 9,
            updatedAt: "2026-12-01T00:00:00.000Z",
            model: { ...validModel(), name: "导入的模型" }
        });
        expect(await store.importJson(backup)).toBe(true);
        const state = get(store);
        expect(state.file.model.name).toBe("导入的模型");
        expect(state.dirty).toBe(false);
        const disk = plugin.files[MODEL_FILE] as ModelFile;
        expect(disk.model.name).toBe("导入的模型");
        // rev restarts from the backup (0) and bumps over the on-disk rev (4).
        expect(disk.rev).toBe(5);
    });

    it("reports an import error and leaves the model untouched for invalid input", async () => {
        const plugin = fakePlugin({ [MODEL_FILE]: savedFile(validModel(), 1) });
        const store = makeStore(plugin);
        await store.load();
        expect(await store.importJson("{not json")).toBe(false);
        const state = get(store);
        expect(state.error).toContain("不是有效的 JSON");
        expect(state.file.model.name).toBe("电商订单系统");
        expect(plugin.saveCalls).toBe(0);
    });
});
