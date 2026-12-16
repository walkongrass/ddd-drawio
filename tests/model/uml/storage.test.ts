import { describe, expect, it } from "vitest";
import {
    LEGACY_BACKUP_FILE,
    LEGACY_BACKUP_NOTICE,
    MODEL_FILE,
    SCHEMA_VERSION,
    StorageError,
    createEmptyModelFile,
    loadModelFile,
    nextModelFile,
    parseModelFile,
    saveModelFile,
    serializeModelFile,
    withTimeout,
    type PluginLike
} from "@/model/uml/storage";
import type { ModelFile } from "@/model/uml/types";
import { clone, validModel } from "./fixtures";

interface FakePlugin extends PluginLike {
    files: Record<string, unknown>;
    data: Record<string, unknown>;
    loadCalls: number;
    saveCalls: number;
    saveLog: { name: string; content: unknown }[];
    loadImpl: ((name: string) => Promise<unknown>) | null;
    saveImpl: ((name: string, content: unknown) => Promise<unknown>) | null;
}

function fakePlugin(files: Record<string, unknown> = {}): FakePlugin {
    const plugin: FakePlugin = {
        files,
        data: {},
        loadCalls: 0,
        saveCalls: 0,
        saveLog: [],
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
            plugin.saveLog.push({ name, content: structuredClone(content) });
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

function savedFile(model = validModel(), rev = 3, updatedAt = "2026-12-16T08:00:00.000Z"): ModelFile {
    return { schemaVersion: 2, rev, updatedAt, model };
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

describe("parseModelFile — schema v2", () => {
    it("treats missing or empty content as an empty first-run file", () => {
        for (const raw of [undefined, null, "", "   "]) {
            const result = parseModelFile(raw);
            expect(result.status).toBe("empty");
            expect(result.file).toEqual(createEmptyModelFile());
            expect(result.file.schemaVersion).toBe(2);
            expect(result.notice).toBeUndefined();
            expect(result.legacyBackup).toBeUndefined();
        }
    });

    it("parses a stored wrapper and normalizes the model", () => {
        const file = savedFile();
        file.model.relations[0].label = undefined as unknown as string;
        const result = parseModelFile(file);
        expect(result.status).toBe("loaded");
        expect(result.file.rev).toBe(3);
        expect(result.file.updatedAt).toBe("2026-12-16T08:00:00.000Z");
        expect(result.file.schemaVersion).toBe(2);
        expect(result.file.model.relations[0].label).toBe("");
        expect(result.file.model.classifiers).toHaveLength(6);
    });

    it("accepts a JSON string wrapper", () => {
        const result = parseModelFile(JSON.stringify(savedFile()));
        expect(result.status).toBe("loaded");
        expect(result.file.model.name).toBe("电商订单系统");
    });

    it("accepts a bare UML model object with rev reset to 0", () => {
        const result = parseModelFile(validModel());
        expect(result.status).toBe("loaded");
        expect(result.file).toMatchObject({ schemaVersion: 2, rev: 0, updatedAt: "" });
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
        expect(result.file.schemaVersion).toBe(2);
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

describe("loadModelFile", () => {
    it("returns loaded content from a schema v2 file", async () => {
        const file = savedFile();
        const plugin = fakePlugin({ [MODEL_FILE]: file });
        const result = await loadModelFile(plugin);
        expect(result.status).toBe("loaded");
        expect(result.file).toEqual(file);
        expect(plugin.saveCalls).toBe(0);
    });

    it("clears the SiYuan session cache before reading", async () => {
        const plugin = fakePlugin({ [MODEL_FILE]: savedFile() });
        plugin.data[MODEL_FILE] = { stale: true };
        await loadModelFile(plugin);
        expect(plugin.data[MODEL_FILE]).toBeUndefined();
        await loadModelFile(plugin);
        // loadData in the fake always returns the file; the cache clear itself is what we check.
        expect(plugin.loadCalls).toBe(2);
    });

    it("backups a non-empty legacy model, then writes the new empty UML file", async () => {
        const raw = legacyDddRaw();
        const plugin = fakePlugin({ [MODEL_FILE]: raw });
        const result = await loadModelFile(plugin);
        expect(result.status).toBe("legacy-backed-up");
        expect(result.notice).toBe(LEGACY_BACKUP_NOTICE);
        expect(result.file).toEqual(createEmptyModelFile());
        expect(plugin.saveLog.map((entry) => entry.name)).toEqual([LEGACY_BACKUP_FILE, MODEL_FILE]);
        expect(plugin.saveLog[0].content).toEqual(raw);
        expect(plugin.saveLog[1].content).toEqual(createEmptyModelFile());
        expect(plugin.files[LEGACY_BACKUP_FILE]).toEqual(raw);
        expect(plugin.files[MODEL_FILE]).toEqual(createEmptyModelFile());
    });

    it("silently resets an empty legacy model and persists the empty UML file", async () => {
        const plugin = fakePlugin({ [MODEL_FILE]: emptyLegacyDddRaw() });
        const result = await loadModelFile(plugin);
        expect(result.status).toBe("empty");
        expect(result.notice).toBeUndefined();
        expect(plugin.saveLog.map((entry) => entry.name)).toEqual([MODEL_FILE]);
        expect(plugin.files[MODEL_FILE]).toEqual(createEmptyModelFile());
    });

    it("does not write anything on a first run without a file", async () => {
        const plugin = fakePlugin();
        const result = await loadModelFile(plugin);
        expect(result.status).toBe("empty");
        expect(plugin.saveCalls).toBe(0);
    });

    it("reports a warning and does not overwrite model.json when the legacy backup fails", async () => {
        const raw = legacyDddRaw();
        const plugin = fakePlugin({ [MODEL_FILE]: raw });
        plugin.saveImpl = async () => ({ code: -1, msg: "磁盘已满" });
        const result = await loadModelFile(plugin);
        expect(result.status).toBe("recovered");
        expect(result.warning).toContain("旧版 DDD 模型备份失败");
        expect(result.warning).toContain("磁盘已满");
        expect(result.file).toEqual(createEmptyModelFile());
        expect(plugin.saveLog.map((entry) => entry.name)).toEqual([LEGACY_BACKUP_FILE]);
        expect(plugin.files[MODEL_FILE]).toEqual(raw);
    });

    it("reports a warning when the backup succeeded but writing the new file fails", async () => {
        const raw = legacyDddRaw();
        const plugin = fakePlugin({ [MODEL_FILE]: raw });
        plugin.saveImpl = async (name: string) => (name === MODEL_FILE ? { code: -1, msg: "只读" } : { code: 0, msg: "", data: null });
        const result = await loadModelFile(plugin);
        expect(result.status).toBe("legacy-backed-up");
        expect(result.notice).toBe(LEGACY_BACKUP_NOTICE);
        expect(result.warning).toContain("只读");
    });

    it("throws a StorageError when reading fails", async () => {
        const plugin = fakePlugin();
        plugin.loadImpl = async () => {
            throw new Error("boom");
        };
        await expect(loadModelFile(plugin)).rejects.toBeInstanceOf(StorageError);
    });
});

describe("saveModelFile / nextModelFile", () => {
    it("saves and verifies code === 0", async () => {
        const plugin = fakePlugin();
        const file = savedFile();
        await saveModelFile(plugin, file);
        expect(plugin.files[MODEL_FILE]).toEqual(file);
        expect(plugin.saveLog[0].name).toBe(MODEL_FILE);
    });

    it("throws on non-zero code, missing code, rejection and timeout", async () => {
        const file = savedFile();
        const p1 = fakePlugin();
        p1.saveImpl = async () => ({ code: -1, msg: "写入失败" });
        await expect(saveModelFile(p1, file)).rejects.toMatchObject({ code: -1 });
        const p2 = fakePlugin();
        p2.saveImpl = async () => ({ msg: "no code" });
        await expect(saveModelFile(p2, file)).rejects.toMatchObject({ code: "E_BAD_RESPONSE" });
        const p3 = fakePlugin();
        p3.saveImpl = async () => {
            throw new Error("network down");
        };
        await expect(saveModelFile(p3, file)).rejects.toBeInstanceOf(StorageError);
        const p4 = fakePlugin();
        p4.saveImpl = () => new Promise(() => {});
        await expect(saveModelFile(p4, file, { timeoutMs: 20 })).rejects.toMatchObject({ code: "E_TIMEOUT" });
    });

    it("nextModelFile bumps rev and schemaVersion with an ISO timestamp", () => {
        const prev = createEmptyModelFile();
        prev.rev = 4;
        const model = validModel();
        const next = nextModelFile(prev, model, new Date("2026-12-16T08:30:00.000Z"));
        expect(next).toEqual({ schemaVersion: 2, rev: 5, updatedAt: "2026-12-16T08:30:00.000Z", model });
        expect(SCHEMA_VERSION).toBe(2);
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
