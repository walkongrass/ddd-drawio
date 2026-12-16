import { describe, expect, it } from "vitest";
import { createSampleModel } from "@/model/uml/sample";
import type { PluginLike } from "@/model/uml/storage";
import { createModelStore } from "@/stores/modelStore";

function fakePlugin(initial: Record<string, unknown> = {}): PluginLike & { files: Record<string, unknown> } {
    const files: Record<string, unknown> = { ...initial };
    return {
        files,
        data: {},
        async loadData(name: string): Promise<unknown> {
            return structuredClone(files[name]);
        },
        async saveData(name: string, content: unknown): Promise<unknown> {
            files[name] = structuredClone(content);
            return { code: 0, msg: "", data: null };
        }
    };
}

const flushMicrotasks = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe("modelStore (UML schema v2)", () => {
    it("loads an empty workspace, updates with debounce, and flushes with rev increments", async () => {
        const plugin = fakePlugin();
        const store = createModelStore(plugin, { debounceMs: 10, now: () => new Date("2026-12-16T08:00:00.000Z") });
        const loaded = await store.load();
        expect(loaded?.status).toBe("empty");
        expect(store.getState().loaded).toBe(true);
        expect(store.getState().file.schemaVersion).toBe(2);

        store.update((m) => {
            m.name = "测试";
        });
        expect(store.getState().dirty).toBe(true);
        await new Promise((resolve) => setTimeout(resolve, 30));
        expect(store.getState().dirty).toBe(false);
        expect(store.getState().savedAt).toBe("2026-12-16T08:00:00.000Z");
        const saved = plugin.files["model.json"] as { schemaVersion: number; rev: number; model: { name: string } };
        expect(saved.schemaVersion).toBe(2);
        expect(saved.rev).toBe(1);
        expect(saved.model.name).toBe("测试");

        store.update((m) => {
            m.name = "再改";
        });
        const ok = await store.flush();
        expect(ok).toBe(true);
        expect((plugin.files["model.json"] as { rev: number }).rev).toBe(2);
        store.dispose();
    });

    it("replaceModel stores the sample model and saves it", async () => {
        const plugin = fakePlugin();
        const store = createModelStore(plugin, { debounceMs: 5 });
        await store.load();
        store.replaceModel(createSampleModel());
        await store.flush();
        const saved = plugin.files["model.json"] as { model: { classifiers: unknown[] } };
        expect(saved.model.classifiers).toHaveLength(6);
        store.dispose();
    });

    it("surfaces the legacy backup notice and warning from loading", async () => {
        const legacy = {
            schemaVersion: 1,
            rev: 2,
            model: { name: "旧", contexts: [{ id: "c" }], relationships: [], aggregates: [], domainServices: [] }
        };
        const plugin = fakePlugin({ "model.json": legacy });
        const store = createModelStore(plugin, { debounceMs: 5 });
        const result = await store.load();
        expect(result?.status).toBe("legacy-backed-up");
        expect(store.getState().notice).toContain("model.v1.backup.json");
        expect(plugin.files["model.v1.backup.json"]).toEqual(legacy);
        store.dispose();
    });

    it("keeps the model dirty and exposes the error when saving fails", async () => {
        const plugin = fakePlugin();
        plugin.saveData = async () => ({ code: -1, msg: "disk full" });
        const store = createModelStore(plugin, { debounceMs: 5 });
        await store.load();
        store.update((m) => {
            m.name = "x";
        });
        const ok = await store.flush();
        expect(ok).toBe(false);
        expect(store.getState().error).toContain("disk full");
        expect(store.getState().dirty).toBe(true);
        store.dispose();
    });

    it("keeps the latest model when an edit arrives during an in-flight save", async () => {
        const plugin = fakePlugin();
        const store = createModelStore(plugin, { debounceMs: 5, timeoutMs: 1000 });
        await store.load();
        store.update((m) => {
            m.name = "first";
        });
        const pending = store.flush();
        store.update((m) => {
            m.name = "second";
        });
        await pending;
        // The newer edit stays in memory and is persisted by the following save.
        expect(store.getState().file.model.name).toBe("second");
        await store.flush();
        await flushMicrotasks();
        expect(store.getState().file.model.name).toBe("second");
        expect(store.getState().dirty).toBe(false);
        const saved = plugin.files["model.json"] as { model: { name: string }; rev: number };
        expect(saved.model.name).toBe("second");
        expect(saved.rev).toBeGreaterThanOrEqual(1);
        store.dispose();
    });
});
