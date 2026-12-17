import { describe, expect, it } from "vitest";
import {
    INDEX_BACKUP_FILE,
    INDEX_FILE,
    INDEX_RECOVERED_WARNING,
    LEGACY_BACKUP_FILE,
    LEGACY_BACKUP_NOTICE,
    LEGACY_PROJECT_ID,
    MODEL_FILE,
    PROJECTS_DIR,
    PROJECT_MISSING_WARNING,
    SCHEMA_VERSION,
    StorageError,
    createEmptyModelFile,
    isProjectId,
    loadIndexBackupFile,
    loadIndexFile,
    loadProjectFile,
    loadWorkspace,
    migratedNotice,
    nextModelFile,
    parseIndexFile,
    parseModelFile,
    parseProjectFile,
    projectFile,
    removeProjectFile,
    saveIndexFile,
    saveProjectFile,
    serializeIndexFile,
    serializeModelFile,
    updateIndexFile,
    withTimeout,
    type PluginLike,
    type ProjectSummary,
    type WorkspaceIndexFile
} from "@/model/uml/storage";
import type { Model, ModelFile } from "@/model/uml/types";
import { clone, validModel } from "./fixtures";

interface FakePlugin extends PluginLike {
    files: Record<string, unknown>;
    data: Record<string, unknown>;
    loadCalls: number;
    saveCalls: number;
    removeCalls: number;
    saveLog: { name: string; content: unknown }[];
    loadImpl: ((name: string) => Promise<unknown>) | null;
    saveImpl: ((name: string, content: unknown) => Promise<unknown>) | null;
    removeImpl: ((name: string) => Promise<unknown>) | null;
}

function fakePlugin(files: Record<string, unknown> = {}): FakePlugin {
    const plugin: FakePlugin = {
        files,
        data: {},
        loadCalls: 0,
        saveCalls: 0,
        removeCalls: 0,
        saveLog: [],
        loadImpl: null,
        saveImpl: null,
        removeImpl: null,
        async loadData(name: string): Promise<unknown> {
            plugin.loadCalls += 1;
            if (plugin.loadImpl) {
                return plugin.loadImpl(name);
            }
            return structuredClone(plugin.files[name]);
        },
        async saveData(name: string, content: unknown): Promise<unknown> {
            plugin.saveCalls += 1;
            plugin.saveLog.push({ name, content: structuredClone(content) });
            if (plugin.saveImpl) {
                return plugin.saveImpl(name, content);
            }
            plugin.files[name] = structuredClone(content);
            plugin.data[name] = structuredClone(content);
            return { code: 0, msg: "", data: null };
        },
        async removeData(name: string): Promise<unknown> {
            plugin.removeCalls += 1;
            if (plugin.removeImpl) {
                return plugin.removeImpl(name);
            }
            if (!(name in plugin.files)) {
                return { code: 404, msg: "not found", data: null };
            }
            delete plugin.files[name];
            delete plugin.data[name];
            return { code: 0, msg: "", data: null };
        }
    };
    return plugin;
}

const NOW = new Date("2026-12-17T06:00:00.000Z");
const now = (): Date => NOW;

function modelFile(model: Model = validModel(), rev = 3, updatedAt = "2026-12-16T08:00:00.000Z"): ModelFile {
    return { schemaVersion: 4, rev, updatedAt, model };
}

function v3Raw(model: Model = validModel(), rev = 7, updatedAt = "2026-12-16T08:00:00.000Z") {
    return { schemaVersion: 3, rev, updatedAt, model };
}

function summary(id: string, name: string, createdAt = "2026-12-16T08:00:00.000Z"): ProjectSummary {
    return { id, name, createdAt };
}

function indexFile(projects: ProjectSummary[], activeProjectId: string, rev = 1): WorkspaceIndexFile {
    return { schemaVersion: 4, rev, activeProjectId, projects };
}

/** Seeds a valid v4 single-project workspace (index + projects/prj-legacy.json). */
function seededWorkspace(name = "电商订单系统", rev = 3): Record<string, unknown> {
    const model = validModel();
    model.name = name;
    return {
        [INDEX_FILE]: indexFile([summary(LEGACY_PROJECT_ID, name)], LEGACY_PROJECT_ID),
        [projectFile(LEGACY_PROJECT_ID)]: modelFile(model, rev)
    };
}

function legacyDddRaw(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        schemaVersion: 1,
        rev: 4,
        updatedAt: "2026-12-15T10:00:00.000Z",
        model: {
            name: "电商订单系统",
            contexts: [{ id: "ctx-1", name: "订单", type: "CORE" }],
            relationships: [],
            aggregates: [{ id: "agg-1", contextId: "ctx-1", name: "订单", entities: [], valueObjects: [], events: [] }],
            domainServices: [],
            aggregateReferences: [],
            ...overrides
        }
    };
}

function emptyLegacyDddRaw(): Record<string, unknown> {
    return {
        schemaVersion: 1,
        rev: 1,
        updatedAt: "",
        model: { name: "", contexts: [], relationships: [], aggregates: [], domainServices: [], aggregateReferences: [] }
    };
}

describe("parseModelFile — legacy model.json parsing", () => {
    it("treats missing or empty content as an empty first-run file", () => {
        for (const raw of [undefined, null, "", "   "]) {
            const result = parseModelFile(raw);
            expect(result.status).toBe("empty");
            expect(result.file).toEqual(createEmptyModelFile());
            expect(result.file.schemaVersion).toBe(4);
            expect(result.notice).toBeUndefined();
            expect(result.legacyBackup).toBeUndefined();
        }
    });

    it("parses a stored wrapper (v2 / v3 / v4) and normalizes the model", () => {
        for (const version of [2, 3, 4]) {
            const file = { schemaVersion: version, rev: 3, updatedAt: "2026-12-16T08:00:00.000Z", model: validModel() };
            (file.model.relations[0] as { label?: unknown }).label = undefined;
            const result = parseModelFile(file);
            expect(result.status).toBe("loaded");
            expect(result.file.rev).toBe(3);
            expect(result.file.updatedAt).toBe("2026-12-16T08:00:00.000Z");
            expect(result.file.schemaVersion).toBe(4);
            expect(result.file.model.relations[0].label).toBe("");
            expect(result.file.model.classifiers).toHaveLength(6);
        }
    });

    it("accepts a JSON string wrapper", () => {
        const result = parseModelFile(JSON.stringify(v3Raw()));
        expect(result.status).toBe("loaded");
        expect(result.file.model.name).toBe("电商订单系统");
    });

    it("accepts a bare UML model object with rev reset to 0", () => {
        const result = parseModelFile(validModel());
        expect(result.status).toBe("loaded");
        expect(result.file).toMatchObject({ schemaVersion: 4, rev: 0, updatedAt: "" });
        expect(result.file.model).toEqual(validModel());
    });

    it("recovers from invalid JSON and unrecognizable shapes", () => {
        expect(parseModelFile("{not json")).toMatchObject({ status: "recovered" });
        expect(parseModelFile("{not json").warning).toContain("已重置为空模型");
        expect(parseModelFile(42).status).toBe("recovered");
        expect(parseModelFile({}).status).toBe("recovered");
        expect(parseModelFile({ model: "oops" }).status).toBe("recovered");
        expect(parseModelFile({ hello: 1 }).status).toBe("recovered");
    });

    it("round-trips serializeModelFile", () => {
        const file = createEmptyModelFile("2026-12-16T08:00:00.000Z");
        expect(JSON.parse(serializeModelFile(file))).toEqual(file);
    });
});

describe("parseModelFile — legacy DDD data (spec §9.1)", () => {
    it("backups and resets a non-empty legacy v1 DDD model", () => {
        const raw = legacyDddRaw();
        const result = parseModelFile(raw);
        expect(result.status).toBe("legacy-backed-up");
        expect(result.legacyBackup).toEqual(raw);
        expect(result.notice).toBe(LEGACY_BACKUP_NOTICE);
        expect(result.file).toEqual(createEmptyModelFile());
        expect(result.file.schemaVersion).toBe(4);
    });

    it("detects legacy DDD models by their keys even without schemaVersion 1", () => {
        const raw = { rev: 2, model: { name: "DDD", contexts: [], aggregates: [{ id: "a" }], relationships: [], domainServices: [] } };
        const result = parseModelFile(raw);
        expect(result.status).toBe("legacy-backed-up");
        expect(result.legacyBackup).toEqual(raw);
    });

    it("silently resets an empty legacy model (no backup, no notice)", () => {
        for (const raw of [emptyLegacyDddRaw(), { schemaVersion: 1, rev: 0, model: { name: "empty", contexts: [], aggregates: [], relationships: [], domainServices: [] } }]) {
            const result = parseModelFile(raw);
            expect(result.status).toBe("empty");
            expect(result.legacyBackup).toBeUndefined();
            expect(result.notice).toBeUndefined();
            expect(result.file).toEqual(createEmptyModelFile());
        }
    });

    it("handles a bare legacy DDD model object", () => {
        const bare = { name: "旧模型", contexts: [{ id: "c" }], aggregates: [], relationships: [], domainServices: [] };
        const result = parseModelFile(bare);
        expect(result.status).toBe("legacy-backed-up");
        expect(result.legacyBackup).toEqual(bare);
        const emptyBare = { name: "", contexts: [], aggregates: [], relationships: [], domainServices: [] };
        expect(parseModelFile(emptyBare).status).toBe("empty");
    });

    it("does not treat a schemaVersion 1 file with UML-only model as DDD data", () => {
        const raw = { schemaVersion: 1, rev: 1, updatedAt: "", model: { name: "UML", packages: [], classifiers: [], relations: [] } };
        // schemaVersion 1 still counts as legacy; its model is empty so it silently resets.
        const result = parseModelFile(raw);
        expect(result.status).toBe("empty");
    });
});

describe("parseProjectFile — schema v2 / v3 / v4 read compatibility", () => {
    it("accepts v2, v3 and v4 wrappers and upgrades them to schema v4 in memory", () => {
        for (const version of [2, 3, 4]) {
            const parsed = parseProjectFile({ schemaVersion: version, rev: 5, updatedAt: "2026-12-16T08:00:00.000Z", model: validModel() });
            expect(parsed.ok).toBe(true);
            if (!parsed.ok) return;
            expect(parsed.file.schemaVersion).toBe(4);
            expect(parsed.file.rev).toBe(5);
            expect(parsed.file.updatedAt).toBe("2026-12-16T08:00:00.000Z");
            expect(parsed.file.model).toEqual(validModel());
        }
    });

    it("normalizes model content and preserves layout overrides", () => {
        const model = validModel();
        model.layout = { packages: { "pkg-order": { x: 12, y: 34, w: 320, h: 220 } }, classifiers: { "n-order": { x: 10, y: 20, w: 300, h: 180 } } };
        const parsed = parseProjectFile({ schemaVersion: 3, rev: 2, updatedAt: "", model });
        expect(parsed.ok).toBe(true);
        if (!parsed.ok) return;
        expect(parsed.file.model.layout).toEqual({
            packages: { "pkg-order": { x: 12, y: 34, w: 320, h: 220 } },
            classifiers: { "n-order": { x: 10, y: 20, w: 300, h: 180 } }
        });
    });

    it("accepts a JSON string and a bare UML model object", () => {
        const fromString = parseProjectFile(JSON.stringify(modelFile()));
        expect(fromString.ok).toBe(true);
        const bare = parseProjectFile(validModel());
        expect(bare.ok).toBe(true);
        if (bare.ok) {
            expect(bare.file).toMatchObject({ schemaVersion: 4, rev: 0, updatedAt: "" });
        }
    });

    it("rejects malformed content, missing model, DDD data and unknown versions", () => {
        expect(parseProjectFile("{not json")).toMatchObject({ ok: false, reason: "工程文件内容不是有效的 JSON" });
        expect(parseProjectFile("   ")).toMatchObject({ ok: false });
        expect(parseProjectFile(42)).toMatchObject({ ok: false });
        expect(parseProjectFile({})).toMatchObject({ ok: false });
        expect(parseProjectFile({ schemaVersion: 4, model: "oops" })).toMatchObject({ ok: false });
        expect(parseProjectFile({ schemaVersion: 1, rev: 1, model: validModel() })).toMatchObject({ ok: false });
        expect(parseProjectFile({ schemaVersion: 5, rev: 1, model: validModel() })).toMatchObject({ ok: false });
        expect(parseProjectFile({ rev: 1, model: validModel() })).toMatchObject({ ok: false });
        expect(parseProjectFile({ schemaVersion: 4, model: legacyDddRaw().model })).toMatchObject({ ok: false });
        expect(parseProjectFile({ hello: 1 })).toMatchObject({ ok: false });
    });
});

describe("project ids, paths and the workspace index", () => {
    it("accepts generated ids and prj-legacy; rejects unsafe paths", () => {
        expect(isProjectId("prj-legacy")).toBe(true);
        expect(isProjectId("prj-m3k2x9a1b4c")).toBe(true);
        for (const bad of ["", "prj-", "prj-A", "../prj-x", "projects/prj-x", "prj-x/y", "model", null, undefined, 42, "pkg-abc"]) {
            expect(isProjectId(bad), String(bad)).toBe(false);
        }
        expect(PROJECTS_DIR).toBe("projects");
        expect(projectFile("prj-legacy")).toBe("projects/prj-legacy.json");
    });

    it("parses a valid index and round-trips serializeIndexFile", () => {
        const index = indexFile([summary("prj-legacy", "订单"), summary("prj-a1", "")], "prj-a1", 4);
        expect(parseIndexFile(index)).toEqual(index);
        expect(parseIndexFile(JSON.stringify(index))).toEqual(index);
        expect(JSON.parse(serializeIndexFile(index))).toEqual(index);
        // Index carries no updatedAt (ordinary saves never rewrite it).
        expect("updatedAt" in (index as unknown as Record<string, unknown>)).toBe(false);
    });

    it("rejects malformed indexes", () => {
        const okProjects = [summary("prj-legacy", "订单")];
        expect(parseIndexFile(undefined)).toBeNull();
        expect(parseIndexFile("")).toBeNull();
        expect(parseIndexFile("{bad")).toBeNull();
        expect(parseIndexFile({ ...indexFile(okProjects, "prj-legacy"), schemaVersion: 3 })).toBeNull();
        expect(parseIndexFile({ ...indexFile(okProjects, "prj-legacy"), rev: -1 })).toBeNull();
        expect(parseIndexFile({ ...indexFile(okProjects, "prj-legacy"), rev: "1" })).toBeNull();
        expect(parseIndexFile(indexFile([], "prj-legacy"))).toBeNull();
        expect(parseIndexFile({ ...indexFile(okProjects, "prj-legacy"), activeProjectId: "prj-missing" })).toBeNull();
        expect(parseIndexFile(indexFile([summary("prj-a", "A"), summary("prj-a", "B")], "prj-a"))).toBeNull();
        expect(parseIndexFile(indexFile([summary("../prj-a", "A")], "../prj-a"))).toBeNull();
        expect(parseIndexFile(indexFile([{ id: "prj-a", name: 1 as unknown as string, createdAt: "" }], "prj-a"))).toBeNull();
        expect(parseIndexFile(indexFile([{ id: "prj-a", name: "A", createdAt: 5 as unknown as string }], "prj-a"))).toBeNull();
    });

    it("loadIndexFile reads index.json and clears the SiYuan cache first; loadIndexBackupFile is best effort", async () => {
        const index = indexFile([summary(LEGACY_PROJECT_ID, "订单")], LEGACY_PROJECT_ID);
        const plugin = fakePlugin({ [INDEX_FILE]: index, [INDEX_BACKUP_FILE]: index });
        plugin.data[INDEX_FILE] = { stale: true };
        expect(await loadIndexFile(plugin)).toEqual(index);
        expect(plugin.data[INDEX_FILE]).toBeUndefined();
        expect(await loadIndexBackupFile(plugin)).toEqual(index);
        const broken = fakePlugin();
        broken.loadImpl = async (name: string) => {
            if (name === INDEX_BACKUP_FILE) throw new Error("boom");
            return undefined;
        };
        expect(await loadIndexBackupFile(broken)).toBeNull();
        expect(await loadIndexFile(broken)).toBeNull();
        broken.loadImpl = async () => {
            throw new Error("network down");
        };
        await expect(loadIndexFile(broken)).rejects.toBeInstanceOf(StorageError);
    });

    it("saveIndexFile verifies code === 0", async () => {
        const index = indexFile([summary(LEGACY_PROJECT_ID, "订单")], LEGACY_PROJECT_ID);
        const plugin = fakePlugin();
        await saveIndexFile(plugin, index);
        expect(plugin.files[INDEX_FILE]).toEqual(index);
        plugin.saveImpl = async () => ({ code: -1, msg: "只读" });
        await expect(saveIndexFile(plugin, index)).rejects.toMatchObject({ code: -1 });
    });
});

describe("loadProjectFile / saveProjectFile / removeProjectFile", () => {
    it("loads a project file from projects/<id>.json and clears its cache entry", async () => {
        const file = modelFile();
        const plugin = fakePlugin({ [projectFile("prj-legacy")]: file });
        plugin.data[projectFile("prj-legacy")] = { stale: true };
        const result = await loadProjectFile(plugin, "prj-legacy");
        expect(result.status).toBe("loaded");
        expect(result.file).toEqual(file);
        expect(result.warning).toBeUndefined();
        expect(plugin.data[projectFile("prj-legacy")]).toBeUndefined();
        expect(plugin.saveCalls).toBe(0);
    });

    it("treats a missing / empty project file as empty with a warning", async () => {
        for (const raw of [undefined, null, "", "  "]) {
            const plugin = fakePlugin({ [projectFile("prj-a")]: raw });
            const result = await loadProjectFile(plugin, "prj-a");
            expect(result.status).toBe("empty");
            expect(result.file).toEqual(createEmptyModelFile());
            expect(result.warning).toBe(PROJECT_MISSING_WARNING);
            expect(plugin.saveCalls).toBe(0);
        }
    });

    it("recovers from corrupt content with a warning", async () => {
        for (const raw of ["{not json", { hello: 1 }, { schemaVersion: 4, model: 5 }]) {
            const plugin = fakePlugin({ [projectFile("prj-a")]: raw });
            const result = await loadProjectFile(plugin, "prj-a");
            expect(result.status).toBe("recovered");
            expect(result.file).toEqual(createEmptyModelFile());
            expect(result.warning).toContain("已重置为空工程");
        }
    });

    it("throws on invalid ids and failed reads", async () => {
        const plugin = fakePlugin();
        await expect(loadProjectFile(plugin, "../prj-x")).rejects.toMatchObject({ code: "E_PROJECT_ID" });
        await expect(saveProjectFile(plugin, "bad id", modelFile())).rejects.toMatchObject({ code: "E_PROJECT_ID" });
        plugin.loadImpl = async () => {
            throw new Error("boom");
        };
        await expect(loadProjectFile(plugin, "prj-a")).rejects.toBeInstanceOf(StorageError);
    });

    it("saves to projects/<id>.json and verifies the kernel response", async () => {
        const plugin = fakePlugin();
        const file = modelFile();
        await saveProjectFile(plugin, "prj-a1", file);
        expect(plugin.files[projectFile("prj-a1")]).toEqual(file);
        expect(plugin.saveLog[0].name).toBe("projects/prj-a1.json");
        const p1 = fakePlugin();
        p1.saveImpl = async () => ({ code: -1, msg: "写入失败" });
        await expect(saveProjectFile(p1, "prj-a1", file)).rejects.toMatchObject({ code: -1 });
        const p2 = fakePlugin();
        p2.saveImpl = async () => ({ msg: "no code" });
        await expect(saveProjectFile(p2, "prj-a1", file)).rejects.toMatchObject({ code: "E_BAD_RESPONSE" });
        const p3 = fakePlugin();
        p3.saveImpl = () => new Promise(() => {});
        await expect(saveProjectFile(p3, "prj-a1", file, { timeoutMs: 20 })).rejects.toMatchObject({ code: "E_TIMEOUT" });
    });

    it("removes project files best-effort: 404 counts as success, other failures return false", async () => {
        const ok = fakePlugin({ [projectFile("prj-a")]: modelFile() });
        expect(await removeProjectFile(ok, "prj-a")).toBe(true);
        expect(projectFile("prj-a") in ok.files).toBe(false);

        const missing = fakePlugin();
        expect(await removeProjectFile(missing, "prj-a")).toBe(true);

        const rejected404 = fakePlugin();
        rejected404.removeImpl = async () => {
            throw { code: 404, msg: "not found" };
        };
        expect(await removeProjectFile(rejected404, "prj-a")).toBe(true);

        const rejectedOther = fakePlugin();
        rejectedOther.removeImpl = async () => {
            throw { code: 500, msg: "disk error" };
        };
        expect(await removeProjectFile(rejectedOther, "prj-a")).toBe(false);

        const denied = fakePlugin();
        denied.removeImpl = async () => ({ code: 403, msg: "forbidden" });
        expect(await removeProjectFile(denied, "prj-a")).toBe(false);

        const noRemove: PluginLike = { loadData: async () => undefined, saveData: async () => ({ code: 0 }) };
        expect(await removeProjectFile(noRemove, "prj-a")).toBe(false);
    });
});

describe("updateIndexFile — read-modify-write index merge", () => {
    it("re-reads index.json, merges only the mutated fields and rolls the backup", async () => {
        const disk = indexFile([summary("prj-a", "A"), summary("prj-b", "B")], "prj-a", 5);
        const plugin = fakePlugin({ [INDEX_FILE]: disk });
        const saved = await updateIndexFile(plugin, (index) => {
            // Only add a new entry; the other window's entries stay untouched.
            index.projects.push(summary("prj-c", "C"));
            return index;
        });
        expect(saved.rev).toBe(6);
        expect(saved.activeProjectId).toBe("prj-a");
        expect(saved.projects.map((p) => p.id)).toEqual(["prj-a", "prj-b", "prj-c"]);
        expect(plugin.files[INDEX_FILE]).toEqual(saved);
        expect(plugin.files[INDEX_BACKUP_FILE]).toEqual(disk);
    });

    it("uses the fallback base when index.json is missing (fresh workspace / half-finished migration)", async () => {
        const fallback = indexFile([summary("prj-a", "")], "prj-a", 0);
        const plugin = fakePlugin();
        const saved = await updateIndexFile(
            plugin,
            (index) => {
                index.projects[0].name = "新名字";
                return index;
            },
            { fallback }
        );
        expect(saved.rev).toBe(1);
        expect(saved.projects[0].name).toBe("新名字");
        expect(plugin.files[INDEX_FILE]).toEqual(saved);
        // No previous valid index → no backup written.
        expect(plugin.files[INDEX_BACKUP_FILE]).toBeUndefined();
    });

    it("uses the fallback base to heal a corrupt index.json only when the caller supplies one (restored from backup)", async () => {
        const fallback = indexFile([summary("prj-a", "甲")], "prj-a", 4);
        const plugin = fakePlugin({ [INDEX_FILE]: "{corrupt" });
        const saved = await updateIndexFile(plugin, (index) => index, { fallback });
        expect(saved.rev).toBe(5);
        expect(plugin.files[INDEX_FILE]).toEqual(saved);
        expect(plugin.saveLog.map((entry) => entry.name)).toEqual([INDEX_FILE]);
    });

    it("aborts without overwriting when the disk index is corrupt and no fallback is given", async () => {
        const corrupt = { schemaVersion: 4, rev: 1, activeProjectId: "nope", projects: [] };
        const plugin = fakePlugin({ [INDEX_FILE]: corrupt });
        let called = false;
        await expect(
            updateIndexFile(plugin, (index) => {
                called = true;
                return index;
            })
        ).rejects.toMatchObject({ code: "E_INDEX_INVALID" });
        expect(called).toBe(false);
        expect(plugin.files[INDEX_FILE]).toEqual(corrupt);
        expect(plugin.files[INDEX_BACKUP_FILE]).toBeUndefined();
        expect(plugin.saveCalls).toBe(0);
        // No fallback: a missing index also aborts instead of overwriting.
        const empty = fakePlugin();
        await expect(updateIndexFile(empty, (index) => index)).rejects.toMatchObject({ code: "E_INDEX_INVALID" });
        expect(empty.saveCalls).toBe(0);
    });

    it("rejects a mutation that would produce an invalid index", async () => {
        const disk = indexFile([summary("prj-a", "A")], "prj-a", 1);
        const plugin = fakePlugin({ [INDEX_FILE]: disk });
        await expect(
            updateIndexFile(plugin, (index) => {
                index.projects = [];
                return index;
            })
        ).rejects.toMatchObject({ code: "E_INDEX_INVALID" });
        expect(plugin.files[INDEX_FILE]).toEqual(disk);
        expect(plugin.saveCalls).toBe(0);
    });

    it("keeps the previous index intact when writing the new index fails", async () => {
        const disk = indexFile([summary("prj-a", "A")], "prj-a", 1);
        const plugin = fakePlugin({ [INDEX_FILE]: disk });
        plugin.saveImpl = async (name: string) => {
            if (name === INDEX_FILE) return { code: -1, msg: "disk full" };
            plugin.files[name] = true;
            return { code: 0, msg: "", data: null };
        };
        await expect(
            updateIndexFile(plugin, (index) => {
                index.projects.push(summary("prj-b", "B"));
                return index;
            })
        ).rejects.toMatchObject({ code: -1 });
        expect(plugin.files[INDEX_FILE]).toEqual(disk);
    });
});

describe("loadWorkspace — valid index (route ①)", () => {
    it("loads the active project and performs no writes", async () => {
        const seeded = seededWorkspace("电商订单系统", 9);
        const plugin = fakePlugin(seeded);
        const result = await loadWorkspace(plugin, { now });
        expect(result.status).toBe("loaded");
        expect(result.indexPersisted).toBe(true);
        expect(result.index.activeProjectId).toBe(LEGACY_PROJECT_ID);
        expect(result.index.projects).toEqual([summary(LEGACY_PROJECT_ID, "电商订单系统")]);
        expect(result.file.rev).toBe(9);
        expect(result.file.model.name).toBe("电商订单系统");
        expect(result.notice).toBeUndefined();
        expect(result.warning).toBeUndefined();
        expect(result.persistError).toBeUndefined();
        expect(plugin.saveCalls).toBe(0);
        await expect(loadWorkspace(plugin, { now })).resolves.toMatchObject({ status: "loaded" });
    });

    it("loads the active project of a multi-project index without touching the others", async () => {
        const second = validModel();
        second.name = "第二工程";
        const plugin = fakePlugin({
            [INDEX_FILE]: indexFile([summary("prj-a", "甲", "2026-12-16T08:00:00.000Z"), summary("prj-b", "第二工程", "2026-12-16T09:00:00.000Z")], "prj-b", 3),
            [projectFile("prj-a")]: modelFile(validModel(), 2),
            [projectFile("prj-b")]: modelFile(second, 4)
        });
        const result = await loadWorkspace(plugin, { now });
        expect(result.status).toBe("loaded");
        expect(result.index.projects.map((p) => p.id)).toEqual(["prj-a", "prj-b"]);
        expect(result.index.activeProjectId).toBe("prj-b");
        expect(result.file.model.name).toBe("第二工程");
        expect(result.file.rev).toBe(4);
        expect(plugin.saveCalls).toBe(0);
    });

    it("uses the project file's name as authoritative and heals a stale index mirror", async () => {
        const seeded = seededWorkspace("工程文件里的名字");
        (seeded[INDEX_FILE] as WorkspaceIndexFile).projects[0].name = "索引里的旧名字";
        const plugin = fakePlugin(seeded);
        const result = await loadWorkspace(plugin, { now });
        expect(result.status).toBe("loaded");
        expect(result.file.model.name).toBe("工程文件里的名字");
        expect(result.index.projects[0].name).toBe("工程文件里的名字");
        const disk = plugin.files[INDEX_FILE] as WorkspaceIndexFile;
        expect(disk.projects[0].name).toBe("工程文件里的名字");
        expect(disk.rev).toBe(2);
        expect((plugin.files[INDEX_BACKUP_FILE] as WorkspaceIndexFile).projects[0].name).toBe("索引里的旧名字");
    });

    it("keeps the healed name in memory when the index rewrite fails", async () => {
        const seeded = seededWorkspace("新名字");
        (seeded[INDEX_FILE] as WorkspaceIndexFile).projects[0].name = "旧名字";
        const plugin = fakePlugin(seeded);
        plugin.saveImpl = async () => ({ code: -1, msg: "只读" });
        const result = await loadWorkspace(plugin, { now });
        expect(result.status).toBe("loaded");
        expect(result.indexPersisted).toBe(true);
        expect(result.index.projects[0].name).toBe("新名字");
        expect(result.warning).toBeUndefined();
    });

    it("warns and yields an empty model (keeping the index name) when the active project file is missing or corrupt", async () => {
        const missing = fakePlugin({ [INDEX_FILE]: indexFile([summary("prj-a", "甲")], "prj-a") });
        const resMissing = await loadWorkspace(missing, { now });
        expect(resMissing.status).toBe("loaded");
        expect(resMissing.file).toEqual({ ...createEmptyModelFile(), model: { ...createEmptyModelFile().model, name: "甲" } });
        expect(resMissing.file.model.packages).toHaveLength(0);
        expect(resMissing.warning).toBe(PROJECT_MISSING_WARNING);
        expect(missing.saveCalls).toBe(0);

        const corrupt = fakePlugin({ [INDEX_FILE]: indexFile([summary("prj-a", "甲")], "prj-a"), [projectFile("prj-a")]: "{oops" });
        const resCorrupt = await loadWorkspace(corrupt, { now });
        expect(resCorrupt.status).toBe("loaded");
        expect(resCorrupt.file.model.name).toBe("甲");
        expect(resCorrupt.file.model.packages).toHaveLength(0);
        expect(resCorrupt.file.model.classifiers).toHaveLength(0);
        expect(resCorrupt.warning).toContain("已重置为空工程");
        // The index name already matches (the last known name was adopted), so nothing is rewritten.
        expect((corrupt.files[INDEX_FILE] as WorkspaceIndexFile).projects[0].name).toBe("甲");
        expect(corrupt.saveCalls).toBe(0);
    });

    it("propagates a failed index read instead of falling back", async () => {
        const plugin = fakePlugin(seededWorkspace());
        plugin.loadImpl = async (name: string) => {
            if (name === INDEX_FILE) throw new Error("boom");
            return plugin.files[name];
        };
        await expect(loadWorkspace(plugin, { now })).rejects.toBeInstanceOf(StorageError);
        expect(plugin.saveCalls).toBe(0);
    });
});

describe("loadWorkspace — index restored from index.bak.json (route ②)", () => {
    it("restores the backup, rewrites index.json and warns", async () => {
        const backup = indexFile([summary(LEGACY_PROJECT_ID, "订单")], LEGACY_PROJECT_ID, 4);
        const model = validModel();
        model.name = "订单";
        const plugin = fakePlugin({
            [INDEX_FILE]: "{corrupt",
            [INDEX_BACKUP_FILE]: backup,
            [projectFile(LEGACY_PROJECT_ID)]: modelFile(model, 2)
        });
        const result = await loadWorkspace(plugin, { now });
        expect(result.status).toBe("index-recovered");
        expect(result.warning).toBe(INDEX_RECOVERED_WARNING);
        expect(result.index).toEqual(backup);
        expect(result.indexPersisted).toBe(true);
        expect(result.file.model.name).toBe("订单");
        expect(plugin.files[INDEX_FILE]).toEqual(backup);
    });

    it("also restores when index.json is missing", async () => {
        const model = validModel();
        model.name = "甲";
        const backup = indexFile([summary("prj-a", "甲")], "prj-a", 2);
        const plugin = fakePlugin({ [INDEX_BACKUP_FILE]: backup, [projectFile("prj-a")]: modelFile(model, 1) });
        const result = await loadWorkspace(plugin, { now });
        expect(result.status).toBe("index-recovered");
        expect(result.indexPersisted).toBe(true);
        expect(result.file.model.name).toBe("甲");
        expect(plugin.files[INDEX_FILE]).toEqual(backup);
    });

    it("combines the recovery warning with a project warning and survives a failed rewrite", async () => {
        const backup = indexFile([summary("prj-a", "甲")], "prj-a", 2);
        const plugin = fakePlugin({ [INDEX_FILE]: "{corrupt", [INDEX_BACKUP_FILE]: backup });
        plugin.saveImpl = async () => ({ code: -1, msg: "只读" });
        const result = await loadWorkspace(plugin, { now });
        expect(result.status).toBe("index-recovered");
        expect(result.warning).toBe(`${INDEX_RECOVERED_WARNING}；${PROJECT_MISSING_WARNING}`);
        expect(result.indexPersisted).toBe(false);
        expect(result.file.model.name).toBe("甲");
        expect(result.file.model.packages).toHaveLength(0);
    });
});

describe("loadWorkspace — legacy model.json migration (route ③)", () => {
    it("treats missing / empty model.json as a fresh workspace without writing anything", async () => {
        for (const raw of [undefined, null, "", "  "]) {
            const plugin = fakePlugin(raw === undefined ? {} : { [MODEL_FILE]: raw });
            const result = await loadWorkspace(plugin, { now });
            expect(result.status).toBe("empty");
            expect(result.indexPersisted).toBe(false);
            expect(result.file).toEqual(createEmptyModelFile());
            expect(result.index.projects).toHaveLength(1);
            const [only] = result.index.projects;
            expect(only.id).toMatch(/^prj-[a-z0-9]+$/);
            expect(only.name).toBe("");
            expect(only.createdAt).toBe("2026-12-17T06:00:00.000Z");
            expect(result.index.activeProjectId).toBe(only.id);
            expect(result.notice).toBeUndefined();
            expect(result.warning).toBeUndefined();
            expect(result.persistError).toBeUndefined();
            expect(plugin.saveCalls).toBe(0);
        }
    });

    it("resets an empty legacy DDD v1 model silently to a fresh workspace", async () => {
        const plugin = fakePlugin({ [MODEL_FILE]: emptyLegacyDddRaw() });
        const result = await loadWorkspace(plugin, { now });
        expect(result.status).toBe("empty");
        expect(result.index.projects).toHaveLength(1);
        expect(result.index.projects[0].id).not.toBe(LEGACY_PROJECT_ID);
        expect(plugin.saveCalls).toBe(0);
    });

    it("backs up a non-empty DDD v1 model and starts a fresh workspace", async () => {
        const raw = legacyDddRaw();
        const plugin = fakePlugin({ [MODEL_FILE]: raw });
        const result = await loadWorkspace(plugin, { now });
        expect(result.status).toBe("legacy-backed-up");
        expect(result.notice).toBe(LEGACY_BACKUP_NOTICE);
        expect(result.indexPersisted).toBe(false);
        expect(plugin.saveLog.map((entry) => entry.name)).toEqual([LEGACY_BACKUP_FILE]);
        expect(plugin.files[LEGACY_BACKUP_FILE]).toEqual(raw);
        // 0.2.0 never writes model.json.
        expect(plugin.files[MODEL_FILE]).toEqual(raw);
    });

    it("warns and starts empty when the DDD v1 backup fails", async () => {
        const raw = legacyDddRaw();
        const plugin = fakePlugin({ [MODEL_FILE]: raw });
        plugin.saveImpl = async () => ({ code: -1, msg: "磁盘已满" });
        const result = await loadWorkspace(plugin, { now });
        expect(result.status).toBe("recovered");
        expect(result.warning).toContain("旧版 DDD 模型备份失败");
        expect(result.warning).toContain("磁盘已满");
        expect(result.file).toEqual(createEmptyModelFile());
        expect(plugin.files[MODEL_FILE]).toEqual(raw);
    });

    it("recovers from an unparseable model.json without writing anything", async () => {
        const plugin = fakePlugin({ [MODEL_FILE]: "{not json" });
        const result = await loadWorkspace(plugin, { now });
        expect(result.status).toBe("recovered");
        expect(result.warning).toContain("model.json 内容不是有效的 JSON");
        expect(result.warning).toContain("已重置为空模型");
        expect(plugin.saveCalls).toBe(0);
    });

    it("migrates a valid v3 model.json losslessly into prj-legacy and keeps model.json read-only", async () => {
        const model = validModel();
        model.layout = { packages: { "pkg-order": { x: 12, y: 34, w: 320, h: 220 } }, classifiers: { "n-order": { x: 10, y: 20, w: 300, h: 180 } } };
        const raw = v3Raw(model, 90, "2026-12-15T12:00:00.000Z");
        const rawSnapshot = structuredClone(raw);
        const plugin = fakePlugin({ [MODEL_FILE]: raw });
        const result = await loadWorkspace(plugin, { now });

        expect(result.status).toBe("migrated");
        expect(result.notice).toBe("已将原有模型迁移为工程「电商订单系统」");
        expect(result.indexPersisted).toBe(true);
        expect(result.persistError).toBeUndefined();
        expect(result.index).toEqual(indexFile([summary(LEGACY_PROJECT_ID, "电商订单系统", "2026-12-17T06:00:00.000Z")], LEGACY_PROJECT_ID, 1));
        expect(result.file).toEqual({
            schemaVersion: 4,
            rev: 90,
            updatedAt: "2026-12-15T12:00:00.000Z",
            model: { ...model, layout: model.layout }
        });

        // Disk: project file + index written; model.json untouched and never written.
        expect(plugin.saveLog.map((entry) => entry.name)).toEqual([projectFile(LEGACY_PROJECT_ID), INDEX_FILE]);
        expect(plugin.files[projectFile(LEGACY_PROJECT_ID)]).toEqual(result.file);
        expect(plugin.files[INDEX_FILE]).toEqual(result.index);
        expect(plugin.files[MODEL_FILE]).toEqual(rawSnapshot);
    });

    it("keeps an empty legacy model name empty and shows the placeholder in the notice", async () => {
        const model = validModel();
        model.name = "";
        const plugin = fakePlugin({ [MODEL_FILE]: v3Raw(model, 5) });
        const result = await loadWorkspace(plugin, { now });
        expect(result.status).toBe("migrated");
        expect(result.notice).toBe("已将原有模型迁移为工程「未命名工程」");
        expect(result.index.projects[0].name).toBe("");
        expect(result.file.model.name).toBe("");
        expect(migratedNotice("   ")).toBe("已将原有模型迁移为工程「未命名工程」");
        expect(migratedNotice("订单")).toBe("已将原有模型迁移为工程「订单」");
    });

    it("migrates a bare / v2 model and fills a missing updatedAt with now", async () => {
        const bare = { schemaVersion: 2, rev: 4, updatedAt: "", model: validModel() };
        const plugin = fakePlugin({ [MODEL_FILE]: bare });
        const result = await loadWorkspace(plugin, { now });
        expect(result.status).toBe("migrated");
        expect(result.file.rev).toBe(4);
        expect(result.file.updatedAt).toBe("2026-12-17T06:00:00.000Z");
    });

    it("is idempotent: a second load uses the index and creates no duplicate project", async () => {
        const plugin = fakePlugin({ [MODEL_FILE]: v3Raw(validModel(), 7) });
        const first = await loadWorkspace(plugin, { now });
        expect(first.status).toBe("migrated");
        const savesAfterFirst = plugin.saveCalls;
        const projectFiles = Object.keys(plugin.files).filter((name) => name.startsWith("projects/"));
        expect(projectFiles).toEqual([projectFile(LEGACY_PROJECT_ID)]);

        const second = await loadWorkspace(plugin, { now });
        expect(second.status).toBe("loaded");
        expect(second.notice).toBeUndefined();
        expect(second.index.projects).toHaveLength(1);
        expect(second.file).toEqual(first.file);
        expect(plugin.saveCalls).toBe(savesAfterFirst);
    });

    it("does not write the index when the project file write fails; the in-memory workspace stays usable", async () => {
        const raw = v3Raw(validModel(), 12);
        const plugin = fakePlugin({ [MODEL_FILE]: raw });
        plugin.saveImpl = async () => ({ code: -1, msg: "disk full" });
        const result = await loadWorkspace(plugin, { now });
        expect(result.status).toBe("migrated");
        expect(result.indexPersisted).toBe(false);
        expect(result.persistError).toContain("disk full");
        expect(result.index.activeProjectId).toBe(LEGACY_PROJECT_ID);
        expect(result.index.projects).toEqual([summary(LEGACY_PROJECT_ID, "电商订单系统", "2026-12-17T06:00:00.000Z")]);
        expect(result.file.rev).toBe(12);
        expect(result.file.model.name).toBe("电商订单系统");
        expect(plugin.saveLog.map((entry) => entry.name)).toEqual([projectFile(LEGACY_PROJECT_ID)]);
        expect(plugin.files[INDEX_FILE]).toBeUndefined();
        expect(plugin.files[MODEL_FILE]).toEqual(raw);

        // Retry after the disk recovers: project file first, then the index (no second project).
        plugin.saveImpl = null;
        const retry = await loadWorkspace(plugin, { now });
        expect(retry.status).toBe("migrated");
        expect(retry.indexPersisted).toBe(true);
        expect(retry.persistError).toBeUndefined();
        expect(retry.index.projects.map((p) => p.id)).toEqual([LEGACY_PROJECT_ID]);
        expect(plugin.files[projectFile(LEGACY_PROJECT_ID)]).toEqual(retry.file);
        expect(plugin.files[INDEX_FILE]).toEqual(retry.index);
    });

    it("handles a half-migration: project file written but index write failed", async () => {
        const raw = v3Raw(validModel(), 12);
        const plugin = fakePlugin({ [MODEL_FILE]: raw });
        plugin.saveImpl = async (name: string, content: unknown) => {
            if (name === INDEX_FILE) return { code: -1, msg: "index down" };
            plugin.files[name] = structuredClone(content);
            return { code: 0, msg: "", data: null };
        };
        const first = await loadWorkspace(plugin, { now });
        expect(first.status).toBe("migrated");
        expect(first.indexPersisted).toBe(false);
        expect(first.persistError).toContain("index down");
        expect(plugin.files[projectFile(LEGACY_PROJECT_ID)]).toEqual(first.file);
        expect(plugin.files[INDEX_FILE]).toBeUndefined();

        // Re-open: index missing → re-enters migration, adopts the already written prj-legacy.json.
        plugin.saveImpl = null;
        const second = await loadWorkspace(plugin, { now });
        expect(second.status).toBe("migrated");
        expect(second.indexPersisted).toBe(true);
        expect(second.persistError).toBeUndefined();
        expect(second.file).toEqual(first.file);
        expect(second.index.projects.map((p) => p.id)).toEqual([LEGACY_PROJECT_ID]);
        expect(plugin.files[INDEX_FILE]).toEqual(second.index);
        expect(plugin.saveLog.filter((entry) => entry.name === projectFile(LEGACY_PROJECT_ID))).toHaveLength(1);
    });

    it("adopts an existing projects/prj-legacy.json instead of overwriting it with the older model.json", async () => {
        const newer = validModel();
        newer.name = "较新的迁移结果";
        newer.classifiers = newer.classifiers.slice(0, 2);
        const plugin = fakePlugin({
            [MODEL_FILE]: v3Raw(validModel(), 5),
            [projectFile(LEGACY_PROJECT_ID)]: modelFile(newer, 8, "2026-12-17T01:00:00.000Z")
        });
        const result = await loadWorkspace(plugin, { now });
        expect(result.status).toBe("migrated");
        expect(result.notice).toBe("已将原有模型迁移为工程「较新的迁移结果」");
        expect(result.file.model.name).toBe("较新的迁移结果");
        expect(result.file.rev).toBe(8);
        expect(result.file.model.classifiers).toHaveLength(2);
        expect(plugin.saveLog.map((entry) => entry.name)).toEqual([INDEX_FILE]);
        expect(plugin.files[INDEX_FILE]).toEqual(result.index);
    });

    it("rebuilds prj-legacy from model.json when both index files are corrupt and leaves orphan project files alone", async () => {
        const orphan = modelFile(validModel(), 2);
        const plugin = fakePlugin({
            [INDEX_FILE]: "{corrupt",
            [INDEX_BACKUP_FILE]: "also corrupt",
            [MODEL_FILE]: v3Raw(validModel(), 6),
            [projectFile("prj-orphan")]: orphan
        });
        const result = await loadWorkspace(plugin, { now });
        expect(result.status).toBe("migrated");
        expect(result.index.projects.map((p) => p.id)).toEqual([LEGACY_PROJECT_ID]);
        expect(plugin.files[projectFile("prj-orphan")]).toEqual(orphan);
        expect(plugin.removeCalls).toBe(0);
    });
});

describe("nextModelFile / withTimeout / fixtures", () => {
    it("nextModelFile bumps rev and schemaVersion with an ISO timestamp", () => {
        const prev = createEmptyModelFile();
        prev.rev = 4;
        const model = validModel();
        const next = nextModelFile(prev, model, new Date("2026-12-16T08:30:00.000Z"));
        expect(next).toEqual({ schemaVersion: 4, rev: 5, updatedAt: "2026-12-16T08:30:00.000Z", model });
        expect(SCHEMA_VERSION).toBe(4);
        expect(nextModelFile(prev, model, new Date("2026-12-16T08:30:00.000Z"), 9).rev).toBe(10);
    });

    it("withTimeout resolves and rejects as expected", async () => {
        await expect(withTimeout(Promise.resolve(7), 50, "读")).resolves.toBe(7);
        await expect(withTimeout(new Promise(() => {}), 10, "读")).rejects.toMatchObject({ code: "E_TIMEOUT" });
    });

    it("clone fixture is independent", () => {
        const a = validModel();
        const b = clone(a);
        b.relations.pop();
        expect(a.relations).toHaveLength(5);
    });
});
