import { describe, expect, it } from "vitest";
import { setMessages } from "@/i18n";
import { clearLayoutOverrides } from "@/model/uml/operations";
import { createSampleModel } from "@/model/uml/sample";
import {
    INDEX_BACKUP_FILE,
    INDEX_FILE,
    INDEX_RECOVERED_WARNING,
    LEGACY_PROJECT_ID,
    PROJECT_MISSING_WARNING,
    createEmptyModelFile,
    isProjectId,
    parseIndexFile,
    projectFile,
    type PluginLike,
    type ProjectSummary,
    type WorkspaceIndexFile
} from "@/model/uml/storage";
import { createEmptyModel, type Model, type ModelFile } from "@/model/uml/types";
import { createModelStore } from "@/stores/modelStore";
import { validModel } from "../model/uml/fixtures";

const NOW = new Date("2026-12-17T06:00:00.000Z");
const now = (): Date => NOW;
const NOW_ISO = "2026-12-17T06:00:00.000Z";
const SEED_AT = "2026-12-16T08:00:00.000Z";

interface FakePlugin extends PluginLike {
    files: Record<string, unknown>;
    data: Record<string, unknown>;
    saveLog: { name: string; content: unknown }[];
    removeLog: string[];
    failSave: ((name: string, content: unknown) => boolean) | null;
    failRemove: ((name: string) => boolean) | null;
    saveImpl: ((name: string, content: unknown) => Promise<unknown>) | null;
    loadImpl: ((name: string) => Promise<unknown>) | null;
}

function fakePlugin(initial: Record<string, unknown> = {}): FakePlugin {
    const plugin: FakePlugin = {
        files: structuredClone(initial),
        data: {},
        saveLog: [],
        removeLog: [],
        failSave: null,
        failRemove: null,
        saveImpl: null,
        loadImpl: null,
        async loadData(name: string): Promise<unknown> {
            if (plugin.loadImpl) {
                return plugin.loadImpl(name);
            }
            return structuredClone(plugin.files[name]);
        },
        async saveData(name: string, content: unknown): Promise<unknown> {
            plugin.saveLog.push({ name, content: structuredClone(content) });
            if (plugin.saveImpl) {
                return plugin.saveImpl(name, content);
            }
            if (plugin.failSave && plugin.failSave(name, content)) {
                return { code: -1, msg: "disk full" };
            }
            plugin.files[name] = structuredClone(content);
            plugin.data[name] = structuredClone(content);
            return { code: 0, msg: "", data: null };
        },
        async removeData(name: string): Promise<unknown> {
            if (plugin.failRemove && plugin.failRemove(name)) {
                return { code: 500, msg: "remove failed" };
            }
            if (!(name in plugin.files)) {
                return { code: 404, msg: "not found", data: null };
            }
            delete plugin.files[name];
            plugin.removeLog.push(name);
            return { code: 0, msg: "", data: null };
        }
    };
    return plugin;
}

const flushMicrotasks = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function namedModel(name: string, base: Model = validModel()): Model {
    const model = structuredClone(base);
    model.name = name;
    return model;
}

function ps(id: string, name: string, createdAt = SEED_AT): ProjectSummary {
    return { id, name, createdAt };
}

interface SeedProject {
    id: string;
    name: string;
    model?: Model;
    rev?: number;
    updatedAt?: string;
    createdAt?: string;
}

/** Builds the v4 workspace files: index.json + one projects/<id>.json per entry. */
function seedWorkspace(projects: SeedProject[], activeProjectId: string, indexRev = 1): Record<string, unknown> {
    const files: Record<string, unknown> = {
        [INDEX_FILE]: {
            schemaVersion: 4,
            rev: indexRev,
            activeProjectId,
            projects: projects.map((project) => ps(project.id, project.name, project.createdAt))
        } satisfies WorkspaceIndexFile
    };
    for (const project of projects) {
        const model = project.model ? structuredClone(project.model) : namedModel(project.name);
        model.name = project.name;
        files[projectFile(project.id)] = {
            schemaVersion: 4,
            rev: project.rev ?? 1,
            updatedAt: project.updatedAt ?? SEED_AT,
            model
        } satisfies ModelFile;
    }
    return files;
}

function readIndex(plugin: FakePlugin): WorkspaceIndexFile | null {
    return parseIndexFile(plugin.files[INDEX_FILE]);
}

function readProject(plugin: FakePlugin, id: string): ModelFile {
    return plugin.files[projectFile(id)] as ModelFile;
}

describe("modelStore — single project basics (schema v4)", () => {
    it("loads an empty workspace without writing, then updates with debounce and flushes with rev increments", async () => {
        const plugin = fakePlugin();
        const store = createModelStore(plugin, { debounceMs: 10, now });
        const loaded = await store.load();
        expect(loaded?.status).toBe("empty");
        const s0 = store.getState();
        expect(s0.loaded).toBe(true);
        expect(s0.file.schemaVersion).toBe(4);
        expect(s0.projects).toHaveLength(1);
        expect(s0.activeProjectId).toBe(s0.projects[0].id);
        expect(isProjectId(s0.activeProjectId)).toBe(true);
        expect(s0.projects[0].name).toBe("");
        expect(s0.projects[0].createdAt).toBe(NOW_ISO);
        expect(s0.dirty).toBe(false);
        expect(plugin.saveLog).toHaveLength(0);

        store.update((m) => {
            m.name = "测试";
        });
        expect(store.getState().dirty).toBe(true);
        await new Promise((resolve) => setTimeout(resolve, 30));
        const s1 = store.getState();
        expect(s1.dirty).toBe(false);
        expect(s1.savedAt).toBe(NOW_ISO);

        const savedProject = readProject(plugin, s0.activeProjectId);
        expect(savedProject.schemaVersion).toBe(4);
        expect(savedProject.rev).toBe(1);
        expect(savedProject.model.name).toBe("测试");
        const idx1 = readIndex(plugin)!;
        expect(idx1.rev).toBe(1);
        expect(idx1.activeProjectId).toBe(s0.activeProjectId);
        expect(idx1.projects).toEqual([{ id: s0.activeProjectId, name: "测试", createdAt: NOW_ISO }]);
        expect(plugin.saveLog.map((entry) => entry.name)).toEqual([projectFile(s0.activeProjectId), INDEX_FILE]);

        store.update((m) => {
            m.name = "再改";
        });
        const ok = await store.flush();
        expect(ok).toBe(true);
        expect(readProject(plugin, s0.activeProjectId).rev).toBe(2);
        const idx2 = readIndex(plugin)!;
        expect(idx2.rev).toBe(2);
        expect(idx2.projects[0].name).toBe("再改");
        expect(plugin.files[INDEX_BACKUP_FILE]).toEqual(idx1);
        store.dispose();
    });

    it("replaceModel (sample / clear) replaces only the content and keeps the project name", async () => {
        const plugin = fakePlugin(seedWorkspace([{ id: "prj-a", name: "订单工程" }], "prj-a"));
        const store = createModelStore(plugin, { debounceMs: 5, now });
        await store.load();
        store.replaceModel(createSampleModel());
        expect(store.getState().file.model.name).toBe("订单工程");
        await store.flush();
        const saved = readProject(plugin, "prj-a");
        expect(saved.model.classifiers).toHaveLength(6);
        expect(saved.model.name).toBe("订单工程");
        // Content-only replacement: the index mirror name did not change, so no index write happened.
        expect(plugin.saveLog.map((entry) => entry.name)).toEqual([projectFile("prj-a")]);

        store.replaceModel(createEmptyModel());
        await store.flush();
        expect(store.getState().file.model.name).toBe("订单工程");
        expect(store.getState().file.model.packages).toHaveLength(0);
        expect(readProject(plugin, "prj-a").model.name).toBe("订单工程");
        store.dispose();
    });

    it("surfaces the legacy DDD backup notice and warning from loading", async () => {
        const legacy = {
            schemaVersion: 1,
            rev: 2,
            model: { name: "旧", contexts: [{ id: "c" }], relationships: [], aggregates: [], domainServices: [] }
        };
        const plugin = fakePlugin({ "model.json": legacy });
        const store = createModelStore(plugin, { debounceMs: 5, now });
        const result = await store.load();
        expect(result?.status).toBe("legacy-backed-up");
        const state = store.getState();
        expect(state.notice).toContain("model.v1.backup.json");
        expect(plugin.files["model.v1.backup.json"]).toEqual(legacy);
        expect(state.projects).toHaveLength(1);
        expect(state.activeProjectId).not.toBe(LEGACY_PROJECT_ID);
        expect(plugin.saveLog.map((entry) => entry.name)).toEqual(["model.v1.backup.json"]);
        expect(state.error).toBe("");
        store.dispose();
    });

    it("keeps the model dirty and exposes the error when saving fails", async () => {
        const plugin = fakePlugin(seedWorkspace([{ id: "prj-a", name: "甲" }], "prj-a"));
        plugin.failSave = () => true;
        const store = createModelStore(plugin, { debounceMs: 5, now });
        await store.load();
        store.update((m) => {
            m.name = "x";
        });
        const ok = await store.flush();
        expect(ok).toBe(false);
        expect(store.getState().error).toContain("disk full");
        expect(store.getState().dirty).toBe(true);
        expect(readProject(plugin, "prj-a").model.name).toBe("甲");
        store.dispose();
    });

    it("keeps the latest model when an edit arrives during an in-flight save", async () => {
        const plugin = fakePlugin(seedWorkspace([{ id: "prj-a", name: "甲" }], "prj-a"));
        const store = createModelStore(plugin, { debounceMs: 5, timeoutMs: 1000, now });
        await store.load();
        store.update((m) => {
            m.name = "first";
        });
        const pending = store.flush();
        store.update((m) => {
            m.name = "second";
        });
        await pending;
        expect(store.getState().file.model.name).toBe("second");
        await store.flush();
        await flushMicrotasks();
        expect(store.getState().file.model.name).toBe("second");
        expect(store.getState().dirty).toBe(false);
        const saved = readProject(plugin, "prj-a");
        expect(saved.model.name).toBe("second");
        expect(saved.rev).toBeGreaterThanOrEqual(1);
        store.dispose();
    });

    it("recovers from a failed load with a usable empty workspace and a retryable error", async () => {
        const plugin = fakePlugin(seedWorkspace([{ id: "prj-a", name: "甲" }], "prj-a"));
        plugin.loadImpl = async (name: string) => {
            if (name === INDEX_FILE) {
                throw new Error("boom");
            }
            return plugin.files[name];
        };
        const store = createModelStore(plugin, { debounceMs: 5, now });
        const result = await store.load();
        expect(result).toBeNull();
        const state = store.getState();
        expect(state.loaded).toBe(true);
        expect(state.error).toContain("boom");
        expect(state.projects).toHaveLength(1);
        expect(isProjectId(state.activeProjectId)).toBe(true);
        expect(state.file.model.name).toBe("");
        // A stray flush on an untouched failed load must not persist anything.
        expect(await store.flush()).toBe(true);
        expect(plugin.saveLog).toHaveLength(0);
        store.dispose();
    });
});

describe("modelStore — legacy migration through load()", () => {
    it("migrates a v3 model.json to prj-legacy once; ordinary saves write only the project file", async () => {
        const model = namedModel("订单系统");
        // v0.5.0 §17.9: a layout loaded from storage must already satisfy the 8px invariant, otherwise
        // load legalises it (moves pkg-order and writes rev + 1); this fixture stays legal so the
        // migration's lossless rev / updatedAt preservation is what is being verified.
        model.layout = { packages: { "pkg-order": { x: 900, y: 420, w: 300, h: 200 } } };
        const raw = { schemaVersion: 3, rev: 41, updatedAt: "2026-12-15T10:00:00.000Z", model };
        const plugin = fakePlugin({ "model.json": structuredClone(raw) });
        const store = createModelStore(plugin, { debounceMs: 5, now });
        const result = await store.load();
        expect(result?.status).toBe("migrated");
        const state = store.getState();
        expect(state.notice).toBe("已将原有模型迁移为工程「订单系统」");
        expect(state.projects).toEqual([{ id: LEGACY_PROJECT_ID, name: "订单系统", createdAt: NOW_ISO }]);
        expect(state.activeProjectId).toBe(LEGACY_PROJECT_ID);
        expect(state.dirty).toBe(false);
        expect(state.error).toBe("");
        expect(state.savedAt).toBe("2026-12-15T10:00:00.000Z");
        expect(state.file.rev).toBe(41);
        expect(state.file.model.layout).toEqual(model.layout);

        const written = readProject(plugin, LEGACY_PROJECT_ID);
        expect(written.schemaVersion).toBe(4);
        expect(written.rev).toBe(41);
        expect(written.updatedAt).toBe("2026-12-15T10:00:00.000Z");
        expect(plugin.files["model.json"]).toEqual(raw);
        const diskIndex = readIndex(plugin)!;
        expect(diskIndex.activeProjectId).toBe(LEGACY_PROJECT_ID);
        expect(diskIndex.rev).toBe(1);

        // Ordinary save with an unchanged name: project file only, index untouched.
        store.update((m) => {
            m.classifiers[0].name = "改名后的类";
        });
        expect(await store.flush()).toBe(true);
        expect(plugin.saveLog[plugin.saveLog.length - 1].name).toBe(projectFile(LEGACY_PROJECT_ID));
        expect(readProject(plugin, LEGACY_PROJECT_ID).rev).toBe(42);
        expect(readIndex(plugin)).toEqual(diskIndex);
        store.dispose();
    });

    it("keeps the old model usable (dirty + error) when the migration's project file write fails, and retry completes it", async () => {
        const model = namedModel("旧工程");
        const plugin = fakePlugin({ "model.json": { schemaVersion: 3, rev: 12, updatedAt: "2026-12-15T10:00:00.000Z", model } });
        plugin.failSave = (name) => name === projectFile(LEGACY_PROJECT_ID);
        const store = createModelStore(plugin, { debounceMs: 5, now });
        const result = await store.load();
        expect(result?.status).toBe("migrated");
        let state = store.getState();
        expect(state.projects).toEqual([{ id: LEGACY_PROJECT_ID, name: "旧工程", createdAt: NOW_ISO }]);
        expect(state.activeProjectId).toBe(LEGACY_PROJECT_ID);
        expect(state.file.model.name).toBe("旧工程");
        expect(state.dirty).toBe(true);
        expect(state.error).toContain("disk full");
        expect(state.savedAt).toBe("");
        expect(plugin.files[INDEX_FILE]).toBeUndefined();
        expect(plugin.files[projectFile(LEGACY_PROJECT_ID)]).toBeUndefined();

        plugin.failSave = null;
        expect(await store.flush()).toBe(true);
        state = store.getState();
        expect(state.dirty).toBe(false);
        expect(state.error).toBe("");
        expect(state.savedAt).toBe(NOW_ISO);
        expect(state.projects).toHaveLength(1);
        const saved = readProject(plugin, LEGACY_PROJECT_ID);
        expect(saved.rev).toBe(13);
        expect(saved.model.name).toBe("旧工程");
        const idx = readIndex(plugin)!;
        expect(idx.projects.map((p) => p.id)).toEqual([LEGACY_PROJECT_ID]);
        expect(idx.activeProjectId).toBe(LEGACY_PROJECT_ID);
        expect((plugin.files["model.json"] as { rev: number }).rev).toBe(12);
        store.dispose();
    });

    it("completes a half-migration (project file written, index failed) on retry without creating a second project", async () => {
        const model = namedModel("半迁移");
        const plugin = fakePlugin({ "model.json": { schemaVersion: 3, rev: 8, updatedAt: "2026-12-15T10:00:00.000Z", model } });
        plugin.failSave = (name) => name === INDEX_FILE;
        const store = createModelStore(plugin, { debounceMs: 5, now });
        const result = await store.load();
        expect(result?.status).toBe("migrated");
        let state = store.getState();
        expect(state.dirty).toBe(true);
        expect(state.error).toContain("disk full");
        expect(readProject(plugin, LEGACY_PROJECT_ID).rev).toBe(8);
        expect(plugin.files[INDEX_FILE]).toBeUndefined();

        plugin.failSave = null;
        expect(await store.flush()).toBe(true);
        state = store.getState();
        expect(state.dirty).toBe(false);
        expect(state.error).toBe("");
        expect(state.projects.map((p) => p.id)).toEqual([LEGACY_PROJECT_ID]);
        expect(readProject(plugin, LEGACY_PROJECT_ID).rev).toBe(9);
        expect(readIndex(plugin)!.projects.map((p) => p.id)).toEqual([LEGACY_PROJECT_ID]);
        store.dispose();
    });
});

describe("modelStore — createProject", () => {
    it("flushes the active project, appends an empty project with a unique default name and switches to it", async () => {
        const plugin = fakePlugin(seedWorkspace([{ id: "prj-a", name: "甲" }], "prj-a"));
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();
        store.update((m) => {
            m.name = "甲改名";
        });
        const res = await store.createProject();
        expect(res.ok).toBe(true);
        const newId = res.id!;
        expect(isProjectId(newId)).toBe(true);
        expect(newId).not.toBe("prj-a");
        const state = store.getState();
        expect(state.projects.map((p) => p.name)).toEqual(["甲改名", "未命名工程"]);
        expect(state.projects[1]).toEqual({ id: newId, name: "未命名工程", createdAt: NOW_ISO });
        expect(state.activeProjectId).toBe(newId);
        expect(state.file.model).toEqual(createEmptyModel("未命名工程"));
        expect(state.file.rev).toBe(1);
        expect(state.dirty).toBe(false);
        expect(state.error).toBe("");
        expect(state.savedAt).toBe(NOW_ISO);
        expect(state.switching).toBe(false);
        expect(state.notice).toBe("");
        expect(state.conflict).toBe("");

        // The previous project was flushed first.
        expect(readProject(plugin, "prj-a").model.name).toBe("甲改名");
        const idx = readIndex(plugin)!;
        expect(idx.projects.map((p) => ({ id: p.id, name: p.name }))).toEqual([
            { id: "prj-a", name: "甲改名" },
            { id: newId, name: "未命名工程" }
        ]);
        expect(idx.activeProjectId).toBe(newId);
        const newFile = readProject(plugin, newId);
        expect(newFile.schemaVersion).toBe(4);
        expect(newFile.rev).toBe(1);
        expect(newFile.updatedAt).toBe(NOW_ISO);
        expect(newFile.model).toEqual(createEmptyModel("未命名工程"));

        const res2 = await store.createProject();
        expect(res2.ok).toBe(true);
        expect(store.getState().projects.map((p) => p.name)).toEqual(["甲改名", "未命名工程", "未命名工程 2"]);
        store.dispose();
    });

    it("persists a fresh workspace's first project on the way (project file first, then index)", async () => {
        const plugin = fakePlugin();
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();
        const originalId = store.getState().activeProjectId;
        const res = await store.createProject();
        expect(res.ok).toBe(true);
        const state = store.getState();
        expect(state.projects.map((p) => p.name)).toEqual(["", "未命名工程"]);
        expect(plugin.saveLog.map((entry) => entry.name)).toEqual([
            projectFile(originalId),
            INDEX_FILE,
            projectFile(res.id!),
            INDEX_BACKUP_FILE,
            INDEX_FILE
        ]);
        expect(readIndex(plugin)!.projects.map((p) => p.id)).toEqual([originalId, res.id]);
        expect(readIndex(plugin)!.activeProjectId).toBe(res.id);
        store.dispose();
    });

    it("blocks creation when flushing the active project fails and keeps the retryable error", async () => {
        const plugin = fakePlugin(seedWorkspace([{ id: "prj-a", name: "甲" }], "prj-a"));
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();
        store.update((m) => {
            m.name = "未保存";
        });
        plugin.failSave = (name) => name === projectFile("prj-a");
        const res = await store.createProject();
        expect(res.ok).toBe(false);
        expect(res.error).toContain("disk full");
        expect(res.id).toBeUndefined();
        const state = store.getState();
        expect(state.projects.map((p) => p.id)).toEqual(["prj-a"]);
        expect(state.activeProjectId).toBe("prj-a");
        expect(state.file.model.name).toBe("未保存");
        expect(state.dirty).toBe(true);
        expect(state.error).toContain("disk full");
        expect(state.switching).toBe(false);
        expect(Object.keys(plugin.files).filter((name) => name.startsWith("projects/"))).toEqual([projectFile("prj-a")]);
        expect(readIndex(plugin)!.projects).toHaveLength(1);

        plugin.failSave = null;
        const retry = await store.createProject();
        expect(retry.ok).toBe(true);
        expect(store.getState().projects.map((p) => p.name)).toEqual(["未保存", "未命名工程"]);
        store.dispose();
    });

    it("rolls back the new project file when the index update fails", async () => {
        const plugin = fakePlugin(seedWorkspace([{ id: "prj-a", name: "甲" }], "prj-a"));
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();
        plugin.saveImpl = async (name: string, content: unknown) => {
            if (name === INDEX_FILE) {
                return { code: -1, msg: "index down" };
            }
            plugin.files[name] = structuredClone(content);
            return { code: 0, msg: "", data: null };
        };
        const res = await store.createProject();
        expect(res.ok).toBe(false);
        expect(res.error).toContain("index down");
        const state = store.getState();
        expect(state.projects.map((p) => p.name)).toEqual(["甲"]);
        expect(state.activeProjectId).toBe("prj-a");
        expect(state.file.model.name).toBe("甲");
        expect(state.switching).toBe(false);

        const projectWrites = plugin.saveLog.filter((entry) => entry.name.startsWith("projects/"));
        expect(projectWrites).toHaveLength(1);
        const newId = projectWrites[0].name.slice("projects/".length, -".json".length);
        expect(projectFile(newId) in plugin.files).toBe(false);
        expect(plugin.removeLog).toContain(projectFile(newId));
        expect(readIndex(plugin)!.projects.map((p) => p.id)).toEqual(["prj-a"]);
        store.dispose();
    });

    it("uses localized default names and the numbering suffix", async () => {
        try {
            setMessages({ newProjectName: "Untitled", copyProjectSuffix: " Copy" }, "en_US");
            const plugin = fakePlugin(seedWorkspace([{ id: "prj-a", name: "Order" }], "prj-a"));
            const store = createModelStore(plugin, { debounceMs: 1000, now });
            await store.load();
            const created = await store.createProject();
            expect(created.ok).toBe(true);
            expect(store.getState().projects.map((p) => p.name)).toEqual(["Order", "Untitled"]);
            const copied = await store.copyProject(created.id!);
            expect(copied.ok).toBe(true);
            expect(store.getState().projects.map((p) => p.name)).toEqual(["Order", "Untitled", "Untitled Copy"]);
            const copiedOrder = await store.copyProject("prj-a");
            expect(copiedOrder.ok).toBe(true);
            expect(store.getState().file.model.name).toBe("Order Copy");
            store.dispose();
        } finally {
            setMessages({}, "");
        }
    });
});

describe("modelStore — copyProject", () => {
    it("copies the active project with its manual layout, appends it, activates it and keeps the source intact", async () => {
        const sourceModel = namedModel("订单");
        // v0.5.0 §17.9: legal manual layout (gap ≥ 8px to every non-containing shape) so opening the
        // project leaves it untouched and the copy is a pure deep clone of the manual layout.
        sourceModel.layout = {
            packages: { "pkg-order": { x: 900, y: 420, w: 320, h: 220 } },
            classifiers: { "n-order": { x: 16, y: 150, w: 300, h: 180 } }
        };
        const plugin = fakePlugin(seedWorkspace([{ id: "prj-a", name: "订单", model: sourceModel }], "prj-a"));
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();
        const res = await store.copyProject("prj-a");
        expect(res.ok).toBe(true);
        const copyId = res.id!;
        expect(copyId).not.toBe("prj-a");
        const state = store.getState();
        expect(state.projects.map((p) => p.name)).toEqual(["订单", "订单 副本"]);
        expect(state.activeProjectId).toBe(copyId);
        expect(state.file.model.name).toBe("订单 副本");
        expect(state.file.model.layout).toEqual(sourceModel.layout);
        expect(state.file.model.classifiers).toEqual(sourceModel.classifiers);
        expect(state.file.rev).toBe(1);
        expect(state.dirty).toBe(false);
        expect(state.switching).toBe(false);
        expect(readIndex(plugin)!.activeProjectId).toBe(copyId);

        // The copy is a deep clone: editing it leaves the source untouched on disk.
        store.update((m) => {
            m.classifiers[0].name = "改副本里的类";
            m.layout = { classifiers: { "n-order": { x: 99, y: 99 } } };
        });
        expect(await store.flush()).toBe(true);
        expect(store.getState().file.model.classifiers[0].name).toBe("改副本里的类");
        expect(store.getState().file.model.layout).toEqual({ classifiers: { "n-order": { x: 99, y: 99 } } });
        expect(readProject(plugin, "prj-a").model.classifiers[0].name).toBe(sourceModel.classifiers[0].name);
        expect(readProject(plugin, "prj-a").model.layout).toEqual(sourceModel.layout);

        // Copying the copy uses its own name as the base ("{name} 副本"), like Demo v7.
        const res2 = await store.copyProject(copyId);
        expect(res2.ok).toBe(true);
        expect(store.getState().projects.map((p) => p.name)).toEqual(["订单", "订单 副本", "订单 副本 副本"]);
        expect(store.getState().file.model.classifiers[0].name).toBe("改副本里的类");

        // Switching back to the source shows its original content.
        expect((await store.switchProject("prj-a")).ok).toBe(true);
        expect(store.getState().file.model.name).toBe("订单");
        expect(store.getState().file.model.classifiers[0].name).toBe(sourceModel.classifiers[0].name);
        expect(store.getState().file.model.layout).toEqual(sourceModel.layout);
        store.dispose();
    });

    it("copies a non-active source loaded from its own project file", async () => {
        const sourceModel = namedModel("订单");
        // v0.5.0 §17.9: legal manual layout (opening a project with overlaps legalises it on load).
        sourceModel.layout = { packages: { "pkg-order": { x: 900, y: 420, w: 320, h: 220 } } };
        const plugin = fakePlugin(
            seedWorkspace(
                [
                    { id: "prj-a", name: "订单", model: sourceModel },
                    { id: "prj-b", name: "乙" }
                ],
                "prj-a"
            )
        );
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();
        expect((await store.switchProject("prj-b")).ok).toBe(true);
        const res = await store.copyProject("prj-a");
        expect(res.ok).toBe(true);
        const state = store.getState();
        expect(state.projects.map((p) => p.name)).toEqual(["订单", "乙", "订单 副本"]);
        expect(state.activeProjectId).toBe(res.id);
        expect(state.file.model.name).toBe("订单 副本");
        expect(state.file.model.layout).toEqual(sourceModel.layout);
        store.dispose();
    });

    it("copies relation lineStyle and manual bend points (0.9.0 §22.2.5 deep clone)", async () => {
        const sourceModel = namedModel("订单");
        sourceModel.relations[0].lineStyle = "straight";
        sourceModel.relations[1].lineStyle = "bend";
        const routeId = sourceModel.relations[1].id;
        sourceModel.layout = { relations: { [routeId]: [{ x: 300, y: 200 }, { x: 320, y: 260 }] } };
        const plugin = fakePlugin(seedWorkspace([{ id: "prj-a", name: "订单", model: sourceModel }], "prj-a"));
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();
        const res = await store.copyProject("prj-a");
        expect(res.ok).toBe(true);
        const copied = store.getState().file.model;
        expect(copied.relations[0].lineStyle).toBe("straight");
        expect(copied.relations[1].lineStyle).toBe("bend");
        expect(copied.layout?.relations).toEqual(sourceModel.layout.relations);
        expect(readProject(plugin, res.id!).model.relations[0].lineStyle).toBe("straight");

        // Deep clone: resetting the copy's layout / line styles leaves the source untouched.
        store.update((m) => {
            clearLayoutOverrides(m);
        });
        expect(store.getState().file.model.relations.some((relation) => "lineStyle" in relation)).toBe(false);
        expect(store.getState().file.model.layout).toBeUndefined();
        const sourceOnDisk = readProject(plugin, "prj-a").model;
        expect(sourceOnDisk.relations[0].lineStyle).toBe("straight");
        expect(sourceOnDisk.relations[1].lineStyle).toBe("bend");
        expect(sourceOnDisk.layout?.relations?.[routeId]).toEqual([{ x: 300, y: 200 }, { x: 320, y: 260 }]);
        store.dispose();
    });

    it("copies a blank-named fresh project using the base name and persists the original first", async () => {
        const plugin = fakePlugin();
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();
        const originalId = store.getState().activeProjectId;
        const res = await store.copyProject(originalId);
        expect(res.ok).toBe(true);
        const state = store.getState();
        expect(state.projects.map((p) => p.name)).toEqual(["", "未命名工程 副本"]);
        expect(state.activeProjectId).toBe(res.id);
        expect(readProject(plugin, originalId).rev).toBe(1);
        expect(readIndex(plugin)!.projects.map((p) => p.id)).toEqual([originalId, res.id]);
        store.dispose();
    });

    it("rejects unknown sources and sources whose project file is missing or corrupt", async () => {
        const files = seedWorkspace([{ id: "prj-a", name: "甲" }], "prj-a");
        (files[INDEX_FILE] as WorkspaceIndexFile).projects.push(ps("prj-b", "乙"));
        const plugin = fakePlugin(files);
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();
        const unknown = await store.copyProject("prj-nope");
        expect(unknown.ok).toBe(false);
        expect(unknown.error).toBe("工程不存在");
        const missing = await store.copyProject("prj-b");
        expect(missing.ok).toBe(false);
        expect(missing.error).toBe(PROJECT_MISSING_WARNING);
        expect(store.getState().projects.map((p) => p.id)).toEqual(["prj-a", "prj-b"]);
        expect(store.getState().activeProjectId).toBe("prj-a");
        expect(store.getState().switching).toBe(false);
        expect(projectFile("prj-b") in plugin.files).toBe(false);
        store.dispose();
    });
});

describe("modelStore — switchProject", () => {
    it("flushes the active project first, then loads the target and updates the index active id", async () => {
        const files = seedWorkspace(
            [
                { id: "prj-a", name: "甲", rev: 3, updatedAt: "2026-12-16T08:00:00.000Z" },
                { id: "prj-b", name: "乙", rev: 7, updatedAt: "2026-12-16T09:00:00.000Z" }
            ],
            "prj-a",
            5
        );
        const plugin = fakePlugin(files);
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();
        store.update((m) => {
            m.classifiers[0].name = "甲里的类改名";
        });
        const res = await store.switchProject("prj-b");
        expect(res).toEqual({ ok: true, id: "prj-b" });
        const state = store.getState();
        expect(state.activeProjectId).toBe("prj-b");
        expect(state.file.model.name).toBe("乙");
        expect(state.file.rev).toBe(7);
        expect(state.savedAt).toBe("2026-12-16T09:00:00.000Z");
        expect(state.dirty).toBe(false);
        expect(state.error).toBe("");
        expect(state.conflict).toBe("");
        expect(state.loadWarning).toBe("");
        expect(state.switching).toBe(false);

        const aFile = readProject(plugin, "prj-a");
        expect(aFile.rev).toBe(4);
        expect(aFile.model.classifiers[0].name).toBe("甲里的类改名");
        const idx = readIndex(plugin)!;
        expect(idx.activeProjectId).toBe("prj-b");
        expect(idx.rev).toBe(6);
        expect(idx.projects.map((p) => p.name)).toEqual(["甲", "乙"]);

        expect((await store.switchProject("prj-a")).ok).toBe(true);
        expect(store.getState().file.model.classifiers[0].name).toBe("甲里的类改名");
        expect(store.getState().file.rev).toBe(4);
        store.dispose();
    });

    it("treats switching to the active project as a no-op and rejects unknown ids", async () => {
        const plugin = fakePlugin(seedWorkspace([{ id: "prj-a", name: "甲" }], "prj-a"));
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();
        const savesBefore = plugin.saveLog.length;
        expect(await store.switchProject("prj-a")).toEqual({ ok: true, id: "prj-a" });
        expect(plugin.saveLog.length).toBe(savesBefore);
        const unknown = await store.switchProject("prj-nope");
        expect(unknown.ok).toBe(false);
        expect(unknown.error).toBe("工程不存在");
        expect(store.getState().activeProjectId).toBe("prj-a");
        expect(store.getState().switching).toBe(false);
        store.dispose();
    });

    it("blocks the switch when flushing the active project fails and keeps the unsaved content", async () => {
        const plugin = fakePlugin(seedWorkspace([{ id: "prj-a", name: "甲" }, { id: "prj-b", name: "乙" }], "prj-a"));
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();
        store.update((m) => {
            m.classifiers[0].name = "未保存";
        });
        plugin.failSave = (name) => name === projectFile("prj-a");
        const res = await store.switchProject("prj-b");
        expect(res.ok).toBe(false);
        expect(res.error).toContain("disk full");
        let state = store.getState();
        expect(state.activeProjectId).toBe("prj-a");
        expect(state.file.model.name).toBe("甲");
        expect(state.file.model.classifiers[0].name).toBe("未保存");
        expect(state.dirty).toBe(true);
        expect(state.error).toContain("disk full");
        expect(state.switching).toBe(false);
        expect(readIndex(plugin)!.activeProjectId).toBe("prj-a");

        plugin.failSave = null;
        const retry = await store.switchProject("prj-b");
        expect(retry.ok).toBe(true);
        expect(readProject(plugin, "prj-a").model.classifiers[0].name).toBe("未保存");
        expect(store.getState().activeProjectId).toBe("prj-b");
        store.dispose();
    });

    it("warns when the target project file is missing or corrupt (keeping its last known name, no writes)", async () => {
        const files = seedWorkspace([{ id: "prj-a", name: "甲" }], "prj-a");
        (files[INDEX_FILE] as WorkspaceIndexFile).projects.push(ps("prj-b", "乙"), ps("prj-c", "丙"));
        files[projectFile("prj-c")] = "{corrupt";
        const plugin = fakePlugin(files);
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();
        expect((await store.switchProject("prj-b")).ok).toBe(true);
        expect(store.getState().file.model.name).toBe("乙");
        expect(store.getState().file.model.packages).toHaveLength(0);
        expect(store.getState().file.model.classifiers).toHaveLength(0);
        expect(store.getState().loadWarning).toBe(PROJECT_MISSING_WARNING);
        // No dirty content: a flush must not overwrite the missing file or the index.
        const savesAfterSwitch = plugin.saveLog.length;
        expect(await store.flush()).toBe(true);
        expect(plugin.saveLog.length).toBe(savesAfterSwitch);
        expect(projectFile("prj-b") in plugin.files).toBe(false);
        expect(plugin.files[projectFile("prj-c")] as string).toBe("{corrupt");

        expect((await store.switchProject("prj-c")).ok).toBe(true);
        expect(store.getState().loadWarning).toContain("已重置为空工程");
        expect(store.getState().file.model.name).toBe("丙");
        expect(store.getState().file.model.packages).toHaveLength(0);
        expect(store.getState().projects.map((p) => p.name)).toEqual(["甲", "乙", "丙"]);
        store.dispose();
    });

    it("does not block the switch when only the index write fails", async () => {
        const plugin = fakePlugin(seedWorkspace([{ id: "prj-a", name: "甲" }, { id: "prj-b", name: "乙" }], "prj-a"));
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();
        plugin.failSave = (name) => name === INDEX_FILE;
        const res = await store.switchProject("prj-b");
        expect(res.ok).toBe(true);
        const state = store.getState();
        expect(state.activeProjectId).toBe("prj-b");
        expect(state.error).toBe("");
        expect(state.file.model.name).toBe("乙");
        expect(state.switching).toBe(false);
        // Disk index still points at the previous active project (best effort only).
        expect(readIndex(plugin)!.activeProjectId).toBe("prj-a");
        store.dispose();
    });

    it("heals a stale index name mirror when switching to a renamed project", async () => {
        const files = seedWorkspace([{ id: "prj-a", name: "甲" }, { id: "prj-b", name: "旧名" }], "prj-a");
        (files[projectFile("prj-b")] as ModelFile).model.name = "新名";
        const plugin = fakePlugin(files);
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();
        expect((await store.switchProject("prj-b")).ok).toBe(true);
        expect(store.getState().file.model.name).toBe("新名");
        expect(store.getState().projects[1].name).toBe("新名");
        expect(readIndex(plugin)!.projects[1].name).toBe("新名");
        store.dispose();
    });

    it("sets switching while an operation is in flight and serializes concurrent operations", async () => {
        const plugin = fakePlugin(seedWorkspace([{ id: "prj-a", name: "甲" }, { id: "prj-b", name: "乙" }], "prj-a"));
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();
        store.update((m) => {
            m.classifiers[0].name = "待保存";
        });
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        plugin.saveImpl = async (name: string, content: unknown) => {
            if (name === projectFile("prj-a")) {
                await gate;
            }
            plugin.files[name] = structuredClone(content);
            return { code: 0, msg: "", data: null };
        };
        const seen: boolean[] = [];
        const unsubscribe = store.subscribe((s) => seen.push(s.switching));
        const pending = store.switchProject("prj-b");
        await flushMicrotasks();
        expect(store.getState().switching).toBe(true);
        expect(store.getState().activeProjectId).toBe("prj-a");
        // A concurrent operation queues behind the running one (single queue).
        const concurrent = store.switchProject("prj-a");
        release();
        const [first, second] = await Promise.all([pending, concurrent]);
        unsubscribe();
        expect(first.ok).toBe(true);
        expect(second.ok).toBe(true);
        expect(seen).toContain(true);
        expect(store.getState().switching).toBe(false);
        expect(store.getState().activeProjectId).toBe("prj-a");
        store.dispose();
    });
});

describe("modelStore — renameProject", () => {
    it("renames the active project, saving the project file immediately and syncing the index mirror", async () => {
        const plugin = fakePlugin(seedWorkspace([{ id: "prj-a", name: "甲" }, { id: "prj-b", name: "乙" }], "prj-a", 5));
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();

        // Same name: no write at all.
        const savesBefore = plugin.saveLog.length;
        expect(await store.renameProject("prj-a", "甲")).toEqual({ ok: true, id: "prj-a" });
        expect(plugin.saveLog.length).toBe(savesBefore);

        expect(await store.renameProject("prj-a", "新名字")).toEqual({ ok: true, id: "prj-a" });
        let state = store.getState();
        expect(state.file.model.name).toBe("新名字");
        expect(state.dirty).toBe(false);
        expect(state.savedAt).toBe(NOW_ISO);
        expect(state.projects.map((p) => p.name)).toEqual(["新名字", "乙"]);
        expect(readProject(plugin, "prj-a").model.name).toBe("新名字");
        expect(readProject(plugin, "prj-a").rev).toBe(2);
        let idx = readIndex(plugin)!;
        expect(idx.projects[0].name).toBe("新名字");
        expect(idx.activeProjectId).toBe("prj-a");
        expect(idx.rev).toBe(6);

        // An empty name is allowed (placeholder shows in the UI).
        expect((await store.renameProject("prj-a", "")).ok).toBe(true);
        state = store.getState();
        expect(state.file.model.name).toBe("");
        expect(state.projects[0].name).toBe("");
        expect(readIndex(plugin)!.projects[0].name).toBe("");
        expect(readProject(plugin, "prj-a").rev).toBe(3);

        // Names are capped at 60 Unicode code points.
        expect((await store.renameProject("prj-a", "名".repeat(70))).ok).toBe(true);
        expect(Array.from(store.getState().file.model.name)).toHaveLength(60);
        store.dispose();
    });

    it("renames a non-active project from its own file without switching and stays visible to later loads", async () => {
        const plugin = fakePlugin(seedWorkspace([{ id: "prj-a", name: "甲" }, { id: "prj-b", name: "乙" }], "prj-a"));
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();
        const res = await store.renameProject("prj-b", "乙改");
        expect(res).toEqual({ ok: true, id: "prj-b" });
        const state = store.getState();
        expect(state.activeProjectId).toBe("prj-a");
        expect(state.file.model.name).toBe("甲");
        expect(state.projects.map((p) => p.name)).toEqual(["甲", "乙改"]);
        const bFile = readProject(plugin, "prj-b");
        expect(bFile.model.name).toBe("乙改");
        expect(bFile.rev).toBe(2);
        const idx = readIndex(plugin)!;
        expect(idx.projects.map((p) => p.name)).toEqual(["甲", "乙改"]);
        expect(idx.activeProjectId).toBe("prj-a");

        expect((await store.switchProject("prj-b")).ok).toBe(true);
        expect(store.getState().file.model.name).toBe("乙改");
        store.dispose();
    });

    it("reports an error when a non-active rename saved the file but the index write failed", async () => {
        const plugin = fakePlugin(seedWorkspace([{ id: "prj-a", name: "甲" }, { id: "prj-b", name: "乙" }], "prj-a"));
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();
        plugin.failSave = (name) => name === INDEX_FILE;
        const res = await store.renameProject("prj-b", "只改了文件");
        expect(res.ok).toBe(false);
        expect(res.error).toContain("disk full");
        expect(readProject(plugin, "prj-b").model.name).toBe("只改了文件");
        expect(store.getState().projects[1].name).toBe("只改了文件");
        expect(readIndex(plugin)!.projects[1].name).toBe("乙");
        expect(store.getState().activeProjectId).toBe("prj-a");
        store.dispose();
    });

    it("refuses to rename unknown projects or non-active projects whose file is missing or corrupt", async () => {
        const files = seedWorkspace([{ id: "prj-a", name: "甲" }], "prj-a");
        (files[INDEX_FILE] as WorkspaceIndexFile).projects.push(ps("prj-b", "乙"), ps("prj-c", "丙"));
        files[projectFile("prj-c")] = "{corrupt";
        const plugin = fakePlugin(files);
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();
        const unknown = await store.renameProject("prj-nope", "x");
        expect(unknown.ok).toBe(false);
        expect(unknown.error).toBe("工程不存在");
        const missing = await store.renameProject("prj-b", "x");
        expect(missing.ok).toBe(false);
        expect(missing.error).toBe(PROJECT_MISSING_WARNING);
        expect(projectFile("prj-b") in plugin.files).toBe(false);
        const corrupt = await store.renameProject("prj-c", "x");
        expect(corrupt.ok).toBe(false);
        expect(corrupt.error).toContain("已重置为空工程");
        expect(plugin.files[projectFile("prj-c")]).toBe("{corrupt");
        expect(store.getState().projects.map((p) => p.name)).toEqual(["甲", "乙", "丙"]);
        store.dispose();
    });
});

describe("modelStore — deleteProject", () => {
    it("refuses to delete the last project", async () => {
        const plugin = fakePlugin(seedWorkspace([{ id: "prj-a", name: "甲" }], "prj-a"));
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();
        const savesBefore = plugin.saveLog.length;
        const res = await store.deleteProject("prj-a");
        expect(res).toEqual({ ok: false, error: "至少保留一个工程" });
        expect(store.getState().projects).toHaveLength(1);
        expect(store.getState().activeProjectId).toBe("prj-a");
        expect(plugin.saveLog.length).toBe(savesBefore);
        expect(plugin.files[projectFile("prj-a")]).toBeDefined();
        store.dispose();
    });

    it("deleting the active project activates the next one, discards its pending edits and removes its file", async () => {
        const plugin = fakePlugin(
            seedWorkspace(
                [
                    { id: "prj-a", name: "甲" },
                    { id: "prj-b", name: "乙" },
                    { id: "prj-c", name: "丙" }
                ],
                "prj-b",
                4
            )
        );
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();
        store.update((m) => {
            m.classifiers[0].name = "乙里未保存的改动";
        });
        const res = await store.deleteProject("prj-b");
        expect(res).toEqual({ ok: true, id: "prj-b" });
        const state = store.getState();
        expect(state.projects.map((p) => p.id)).toEqual(["prj-a", "prj-c"]);
        expect(state.activeProjectId).toBe("prj-c");
        expect(state.file.model.name).toBe("丙");
        expect(state.dirty).toBe(false);
        expect(state.error).toBe("");
        expect(state.loadWarning).toBe("");
        expect(state.switching).toBe(false);
        const idx = readIndex(plugin)!;
        expect(idx.projects.map((p) => p.id)).toEqual(["prj-a", "prj-c"]);
        expect(idx.activeProjectId).toBe("prj-c");
        expect(projectFile("prj-b") in plugin.files).toBe(false);
        expect(plugin.removeLog).toContain(projectFile("prj-b"));
        // The deleted project's unsaved edit was discarded, never flushed.
        expect(plugin.saveLog.filter((entry) => entry.name === projectFile("prj-b"))).toHaveLength(0);
        store.dispose();
    });

    it("deleting the last active project activates the previous one", async () => {
        const plugin = fakePlugin(seedWorkspace([{ id: "prj-a", name: "甲" }, { id: "prj-b", name: "乙" }], "prj-b"));
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();
        const res = await store.deleteProject("prj-b");
        expect(res.ok).toBe(true);
        expect(store.getState().projects.map((p) => p.id)).toEqual(["prj-a"]);
        expect(store.getState().activeProjectId).toBe("prj-a");
        expect(store.getState().file.model.name).toBe("甲");
        expect(readIndex(plugin)!.activeProjectId).toBe("prj-a");
        expect(projectFile("prj-b") in plugin.files).toBe(false);
        store.dispose();
    });

    it("deleting a non-active project keeps the active project and its pending edits", async () => {
        const plugin = fakePlugin(
            seedWorkspace([{ id: "prj-a", name: "甲" }, { id: "prj-b", name: "乙" }, { id: "prj-c", name: "丙" }], "prj-a")
        );
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();
        store.update((m) => {
            m.classifiers[0].name = "甲里未保存";
        });
        const res = await store.deleteProject("prj-c");
        expect(res.ok).toBe(true);
        let state = store.getState();
        expect(state.activeProjectId).toBe("prj-a");
        expect(state.projects.map((p) => p.id)).toEqual(["prj-a", "prj-b"]);
        expect(state.file.model.classifiers[0].name).toBe("甲里未保存");
        expect(state.dirty).toBe(true);
        let idx = readIndex(plugin)!;
        expect(idx.projects.map((p) => p.id)).toEqual(["prj-a", "prj-b"]);
        expect(idx.activeProjectId).toBe("prj-a");
        expect(projectFile("prj-c") in plugin.files).toBe(false);
        expect(await store.flush()).toBe(true);
        expect(readProject(plugin, "prj-a").model.classifiers[0].name).toBe("甲里未保存");
        expect(readProject(plugin, "prj-b").rev).toBe(1);
        store.dispose();
    });

    it("still deletes when removing the file fails (orphan) and leaves state unchanged when the index write fails", async () => {
        const orphanPlugin = fakePlugin(seedWorkspace([{ id: "prj-a", name: "甲" }, { id: "prj-b", name: "乙" }], "prj-a"));
        orphanPlugin.failRemove = () => true;
        const orphanStore = createModelStore(orphanPlugin, { debounceMs: 1000, now });
        await orphanStore.load();
        const ok = await orphanStore.deleteProject("prj-b");
        expect(ok.ok).toBe(true);
        expect(orphanStore.getState().projects.map((p) => p.id)).toEqual(["prj-a"]);
        expect(readIndex(orphanPlugin)!.projects.map((p) => p.id)).toEqual(["prj-a"]);
        // The file stays on disk as an orphan (no longer referenced by the index).
        expect(projectFile("prj-b") in orphanPlugin.files).toBe(true);
        orphanStore.dispose();

        const plugin = fakePlugin(seedWorkspace([{ id: "prj-a", name: "甲" }, { id: "prj-b", name: "乙" }], "prj-a", 2));
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();
        plugin.failSave = (name) => name === INDEX_FILE;
        const failed = await store.deleteProject("prj-a");
        expect(failed.ok).toBe(false);
        expect(failed.error).toContain("disk full");
        const state = store.getState();
        expect(state.projects.map((p) => p.id)).toEqual(["prj-a", "prj-b"]);
        expect(state.activeProjectId).toBe("prj-a");
        expect(state.file.model.name).toBe("甲");
        expect(state.switching).toBe(false);
        expect(plugin.files[projectFile("prj-a")]).toBeDefined();
        expect(readIndex(plugin)!.projects).toHaveLength(2);
        store.dispose();
    });
});

describe("modelStore — index backup recovery through the store", () => {
    it("restores the index from backup; when the rewrite fails the next save heals index.json from memory", async () => {
        const backup: WorkspaceIndexFile = {
            schemaVersion: 4,
            rev: 4,
            activeProjectId: "prj-a",
            projects: [ps("prj-a", "甲")]
        };
        const plugin = fakePlugin({
            [INDEX_FILE]: "{corrupt",
            [INDEX_BACKUP_FILE]: backup,
            [projectFile("prj-a")]: { schemaVersion: 4, rev: 6, updatedAt: SEED_AT, model: namedModel("甲") }
        });
        plugin.failSave = (name) => name === INDEX_FILE;
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        const result = await store.load();
        expect(result?.status).toBe("index-recovered");
        let state = store.getState();
        expect(state.loadWarning).toBe(INDEX_RECOVERED_WARNING);
        expect(state.error).toBe("");
        expect(state.file.rev).toBe(6);
        expect(state.projects).toEqual([ps("prj-a", "甲")]);

        // Disk recovers: the next save writes the project file and heals index.json from the in-memory index.
        plugin.failSave = null;
        store.update((m) => {
            m.classifiers[0].name = "恢复后的改动";
        });
        expect(await store.flush()).toBe(true);
        state = store.getState();
        expect(state.error).toBe("");
        expect(state.dirty).toBe(false);
        expect(readProject(plugin, "prj-a").rev).toBe(7);
        const healed = readIndex(plugin)!;
        expect(healed.activeProjectId).toBe("prj-a");
        expect(healed.projects).toEqual([ps("prj-a", "甲")]);
        store.dispose();
    });
});

describe("modelStore — per-project rev / conflict and index read-modify-write", () => {
    it("detects a newer rev per project (LWW + conflict) without affecting other projects", async () => {
        const plugin = fakePlugin(seedWorkspace([{ id: "prj-a", name: "甲", rev: 5 }, { id: "prj-b", name: "乙", rev: 1 }], "prj-a"));
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();
        // Another window saved project A in the meantime.
        const other = structuredClone(readProject(plugin, "prj-a"));
        other.rev = 7;
        other.model = namedModel("甲", createSampleModel());
        plugin.files[projectFile("prj-a")] = other;

        store.update((m) => {
            m.classifiers[0].name = "本窗口的改动";
        });
        expect(await store.flush()).toBe(true);
        let state = store.getState();
        expect(state.conflict).toBe("conflict");
        expect(state.file.rev).toBe(8);
        const savedA = readProject(plugin, "prj-a");
        expect(savedA.rev).toBe(8);
        expect(savedA.model.classifiers[0].name).toBe("本窗口的改动");

        // Project B has its own rev chain: switching resets the conflict notice; no conflict for B.
        expect((await store.switchProject("prj-b")).ok).toBe(true);
        state = store.getState();
        expect(state.conflict).toBe("");
        expect(state.file.rev).toBe(1);
        store.update((m) => {
            m.classifiers[0].name = "乙的改动";
        });
        expect(await store.flush()).toBe(true);
        state = store.getState();
        expect(state.conflict).toBe("");
        const savedB = readProject(plugin, "prj-b");
        expect(savedB.rev).toBe(2);
        expect(readProject(plugin, "prj-a").rev).toBe(8);
        store.dispose();
    });

    it("merges index updates with entries added by another window (read-modify-write)", async () => {
        const plugin = fakePlugin(seedWorkspace([{ id: "prj-a", name: "甲" }], "prj-a", 3));
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();
        // Another window adds project prj-x to the index on disk and switches to it.
        const diskIndex = readIndex(plugin)!;
        diskIndex.projects.push(ps("prj-x", "别处的工程"));
        diskIndex.activeProjectId = "prj-x";
        diskIndex.rev = 4;
        plugin.files[INDEX_FILE] = diskIndex;

        const res = await store.renameProject("prj-a", "甲改名");
        expect(res.ok).toBe(true);
        const merged = readIndex(plugin)!;
        expect(merged.rev).toBe(5);
        expect(merged.projects.map((p) => p.id)).toEqual(["prj-a", "prj-x"]);
        expect(merged.projects[0].name).toBe("甲改名");
        // The other window's active choice is preserved; this window keeps viewing its own project.
        expect(merged.activeProjectId).toBe("prj-x");
        expect(store.getState().activeProjectId).toBe("prj-a");
        expect(store.getState().projects.map((p) => p.id)).toEqual(["prj-a"]);
        store.dispose();
    });
});
