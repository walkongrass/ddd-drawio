import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * SiYuan 3.9 data-change contract for plugins (siyuan.d.ts L632-636 / L704-708,
 * app `shouldReloadOnDataChange: plugin => plugin.onDataChanged === Plugin.prototype.onDataChanged`):
 *
 * - a plugin that does NOT override `onDataChanged` is unloaded + loaded again
 *   whenever its petal storage changes — the mounted panel keeps a store bound
 *   to the disposed instance and its saves fail with "Plugin lifecycle has ended";
 * - a plugin that DOES override it is called with the change reason instead
 *   (no reload): `overwrite` = another frontend wrote via file API (the writing
 *   frontend is excluded from its own push), `sync` = cross-device sync merge.
 *
 * These tests use a realistic in-memory Plugin base (loadData / saveData /
 * removeData over kernel-like files) plus the real model store, so they cover
 * both the prototype check SiYuan performs and the hook's no-op semantics:
 * no throw, no extra writes, unsaved in-memory edits survive, no false
 * conflict notice, and the next save still integrates external changes via
 * the per-project rev check and the index read-modify-write merge.
 */

interface KernelState {
    files: Record<string, unknown>;
    writes: string[];
    removes: string[];
    loads: number;
}

const hoisted = vi.hoisted(() => {
    const state: KernelState = {
        files: {},
        writes: [],
        removes: [],
        loads: 0
    };
    class Plugin {
        app = { appId: "test" };
        name = "ddd-drawio";
        i18n: Record<string, string> = {};
        data: Record<string, unknown> = {};
        addIcons(): void {}
        addTopBar(): void {}
        addTab(): void {}
        addCommand(): void {}
        onload(): void {}
        onunload(): void {}
        onDataChanged(_reason?: "sync" | "overwrite"): void {}
        async loadData(name: string): Promise<unknown> {
            state.loads += 1;
            return structuredClone(state.files[name]);
        }
        async saveData(name: string, content: unknown): Promise<unknown> {
            state.writes.push(name);
            state.files[name] = structuredClone(content);
            this.data[name] = structuredClone(content);
            return { code: 0, msg: "", data: null };
        }
        async removeData(name: string): Promise<unknown> {
            state.removes.push(name);
            delete state.files[name];
            delete this.data[name];
            return { code: 0, msg: "", data: null };
        }
    }
    return { state, Plugin };
});

vi.mock("siyuan", () => ({
    Plugin: hoisted.Plugin,
    openTab: vi.fn(async () => undefined),
    // v1.13 §22.4.2: the plugin entry creates the update controller on load.
    getFrontend: () => "desktop",
    fetchSyncPost: vi.fn(async () => ({ code: 0, msg: "", data: null }))
}));
vi.mock("@/ui/ModelPanel.svelte", () => ({ default: {} }));
vi.mock("@/index.scss", () => ({}));

import { Plugin } from "siyuan";
import UmlClassDiagramPlugin from "@/index";
import { INDEX_FILE, parseIndexFile, projectFile } from "@/model/uml/storage";
import type { ModelFile } from "@/model/uml/types";
import type { ModelStore } from "@/stores/modelStore";
import { validModel } from "./model/uml/fixtures";

const SEED_AT = "2026-12-16T08:00:00.000Z";

function seedWorkspace(): void {
    const model = validModel();
    model.name = "订单工程";
    hoisted.state.files = {
        [INDEX_FILE]: {
            schemaVersion: 4,
            rev: 3,
            activeProjectId: "prj-a",
            projects: [{ id: "prj-a", name: "订单工程", createdAt: SEED_AT }]
        },
        [projectFile("prj-a")]: {
            schemaVersion: 4,
            rev: 5,
            updatedAt: SEED_AT,
            model
        } satisfies ModelFile
    };
}

function storeOf(plugin: UmlClassDiagramPlugin): ModelStore {
    return (plugin as unknown as { store: ModelStore }).store;
}

describe("plugin onDataChanged — SiYuan 3.9 data-change contract", () => {
    let plugin: UmlClassDiagramPlugin;

    beforeEach(async () => {
        hoisted.state.files = {};
        hoisted.state.writes = [];
        hoisted.state.removes = [];
        hoisted.state.loads = 0;
        seedWorkspace();
        plugin = new UmlClassDiagramPlugin({} as never);
        await plugin.onload();
    });

    afterEach(async () => {
        // Let any pending teardown flush settle before the next test resets the fake kernel.
        plugin.onunload();
        await new Promise((resolve) => setTimeout(resolve, 0));
    });

    it("overrides the base hook, so SiYuan calls it instead of reloading the whole plugin", () => {
        // This is exactly the predicate behind SiYuan's shouldReloadOnDataChange:
        // plugin.onDataChanged === Plugin.prototype.onDataChanged -> unload + load.
        expect(UmlClassDiagramPlugin.prototype.onDataChanged).not.toBe(Plugin.prototype.onDataChanged);
        expect(Object.prototype.hasOwnProperty.call(UmlClassDiagramPlugin.prototype, "onDataChanged")).toBe(true);
        expect(typeof plugin.onDataChanged).toBe("function");
    });

    it("is a no-op for the window's own writes: no throw, no writes, state untouched, no false conflict", async () => {
        const store = storeOf(plugin);
        // Own edit + save (the kernel excludes the writer from its own push, so this
        // also covers calling the hook defensively with no reason after a self write).
        store.update((draft) => {
            draft.classifiers[0].name = "OwnRename";
        });
        expect(await store.flush()).toBe(true);
        const before = store.getState();
        const writesAfterFlush = [...hoisted.state.writes];
        const loadsAfterFlush = hoisted.state.loads;

        await expect(Promise.resolve(plugin.onDataChanged())).resolves.toBeUndefined();

        const after = store.getState();
        expect(after).toEqual(before);
        expect(after.dirty).toBe(false);
        expect(after.error).toBe("");
        expect(after.conflict).toBe("");
        expect(hoisted.state.writes).toEqual(writesAfterFlush);
        expect(hoisted.state.loads).toBe(loadsAfterFlush);
    });

    it("overwrite / sync notifications keep unsaved in-memory edits and do not reload the workspace", async () => {
        const store = storeOf(plugin);
        store.update((draft) => {
            draft.classifiers[0].name = "本窗口未保存的改动";
        });
        const dirty = store.getState();
        expect(dirty.dirty).toBe(true);

        // Another frontend saves project A (newer rev, different content) and adds
        // a new project to the shared index.
        const externalA = structuredClone(hoisted.state.files[projectFile("prj-a")]) as ModelFile;
        externalA.rev = 7;
        externalA.model.classifiers[0].name = "别处保存的类";
        hoisted.state.files[projectFile("prj-a")] = externalA;
        hoisted.state.files[projectFile("prj-x")] = {
            schemaVersion: 4,
            rev: 1,
            updatedAt: SEED_AT,
            model: { ...validModel(), name: "别处的工程" }
        } satisfies ModelFile;
        const diskIndex = parseIndexFile(hoisted.state.files[INDEX_FILE])!;
        diskIndex.projects.push({ id: "prj-x", name: "别处的工程", createdAt: SEED_AT });
        diskIndex.activeProjectId = "prj-x";
        diskIndex.rev = 4;
        hoisted.state.files[INDEX_FILE] = diskIndex;

        const writesBefore = hoisted.state.writes.length;
        const loadsBefore = hoisted.state.loads;
        await expect(Promise.resolve(plugin.onDataChanged("overwrite"))).resolves.toBeUndefined();
        await expect(Promise.resolve(plugin.onDataChanged("sync"))).resolves.toBeUndefined();
        await expect(Promise.resolve(plugin.onDataChanged(undefined))).resolves.toBeUndefined();

        // Nothing was reloaded, written or discarded; no conflict is reported yet.
        const afterNotice = store.getState();
        expect(afterNotice.file.model).toEqual(dirty.file.model);
        expect(afterNotice.file.model.classifiers[0].name).toBe("本窗口未保存的改动");
        expect(afterNotice.dirty).toBe(true);
        expect(afterNotice.conflict).toBe("");
        expect(afterNotice.error).toBe("");
        expect(afterNotice.projects).toEqual(dirty.projects);
        expect(afterNotice.activeProjectId).toBe("prj-a");
        expect(hoisted.state.writes.length).toBe(writesBefore);
        expect(hoisted.state.loads).toBe(loadsBefore);

        // The next save completes normally: the newer on-disk rev is detected on save
        // (last-write-wins + conflict notice) and the index RMW merge keeps prj-x.
        expect(await store.flush()).toBe(true);
        const saved = store.getState();
        expect(saved.error).toBe("");
        expect(saved.conflict).toBe("conflict");
        expect(saved.file.rev).toBe(8);
        const onDisk = hoisted.state.files[projectFile("prj-a")] as ModelFile;
        expect(onDisk.rev).toBe(8);
        expect(onDisk.model.classifiers[0].name).toBe("本窗口未保存的改动");
        const merged = parseIndexFile(hoisted.state.files[INDEX_FILE])!;
        expect(merged.projects.map((project) => project.id)).toEqual(["prj-a", "prj-x"]);
        expect(merged.activeProjectId).toBe("prj-x");
        expect(store.getState().projects.map((project) => project.id)).toEqual(["prj-a"]);
    });

    it("keeps the mounted panel's store alive and saving after an external overwrite notification", async () => {
        const store = storeOf(plugin);
        // This is the original repro: another frontend's write arrives as a
        // data-change notification, then the user keeps editing in this panel.
        await plugin.onDataChanged("overwrite");
        expect(storeOf(plugin)).toBe(store);

        store.update((draft) => {
            draft.classifiers[0].name = "通知之后继续编辑";
        });
        expect(await store.flush()).toBe(true);
        const state = store.getState();
        expect(state.error).toBe("");
        expect(state.conflict).toBe("");
        expect(state.dirty).toBe(false);
        expect(state.file.rev).toBe(6);
        const onDisk = hoisted.state.files[projectFile("prj-a")] as ModelFile;
        expect(onDisk.rev).toBe(6);
        expect(onDisk.model.classifiers[0].name).toBe("通知之后继续编辑");
    });
});
