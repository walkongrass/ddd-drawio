import { describe, expect, it } from "vitest";
import {
    MODEL_FILE,
    StorageError,
    createEmptyModelFile,
    loadModelFile,
    nextModelFile,
    parseImportedModelJson,
    parseModelFile,
    saveModelFile,
    serializeModelFile,
    withTimeout,
    type PluginLike
} from "@/model/storage";
import type { ModelFile } from "@/model/ddd/types";
import { validModel } from "./ddd/fixtures";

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

function savedFile(model = validModel(), rev = 3, updatedAt = "2026-12-16T04:00:00.000Z"): ModelFile {
    return { schemaVersion: 1, rev, updatedAt, model };
}

describe("parseModelFile", () => {
    it("treats missing or empty content as an empty first-run file", () => {
        for (const raw of [undefined, null, "", "   "]) {
            const result = parseModelFile(raw);
            expect(result.status).toBe("empty");
            expect(result.file).toEqual(createEmptyModelFile());
        }
    });

    it("parses a stored wrapper object and normalizes the model", () => {
        const file = savedFile();
        file.model.aggregates[0].methods = undefined as unknown as string[];
        const result = parseModelFile(structuredClone(file));
        expect(result.status).toBe("loaded");
        expect(result.warning).toBeUndefined();
        expect(result.file.schemaVersion).toBe(1);
        expect(result.file.rev).toBe(3);
        expect(result.file.updatedAt).toBe("2026-12-16T04:00:00.000Z");
        expect(result.file.model.name).toBe("电商订单系统");
        expect(result.file.model.aggregates[0].methods).toEqual([]);
        expect(result.file.model.aggregates[0].entities[0].methods).toEqual(["subtotal(): Money"]);
    });

    it("parses a JSON string returned by loadData", () => {
        const result = parseModelFile(JSON.stringify(savedFile()));
        expect(result.status).toBe("loaded");
        expect(result.file.rev).toBe(3);
        expect(result.file.model.contexts).toHaveLength(2);
    });

    it("accepts a legacy bare model object and wraps it", () => {
        const { contexts, relationships, aggregates, domainServices, aggregateReferences, name } = validModel();
        const result = parseModelFile({
            name,
            contexts,
            relationships,
            aggregates,
            domainServices,
            aggregateReferences
        });
        expect(result.status).toBe("loaded");
        expect(result.file.rev).toBe(0);
        expect(result.file.updatedAt).toBe("");
        expect(result.file.model.name).toBe("电商订单系统");
        expect(result.file.model.aggregates[0].methods).toHaveLength(2);
    });

    it("coerces invalid rev/updatedAt metadata without rejecting the file", () => {
        const result = parseModelFile({ schemaVersion: 1, rev: -4, updatedAt: 42, model: validModel() });
        expect(result.status).toBe("loaded");
        expect(result.file.rev).toBe(0);
        expect(result.file.updatedAt).toBe("");

        const fractional = parseModelFile({ rev: 2.9, updatedAt: "t", model: validModel() });
        expect(fractional.file.rev).toBe(2);
    });

    it("recovers from unreadable content with an empty model and a warning", () => {
        const broken = parseModelFile("{not json");
        expect(broken.status).toBe("recovered");
        expect(broken.file).toEqual(createEmptyModelFile());
        expect(broken.warning).toContain("已重置为空模型");

        expect(parseModelFile(42).status).toBe("recovered");
        expect(parseModelFile([1, 2]).status).toBe("recovered");
        expect(parseModelFile({ model: "nope" }).status).toBe("recovered");
        expect(parseModelFile({ unrelated: true }).status).toBe("recovered");
        expect(parseModelFile({ model: "nope" }).warning).toContain("缺少模型数据");
    });
});

describe("loadModelFile", () => {
    it("loads and normalizes model.json through the plugin", async () => {
        const plugin = fakePlugin({ [MODEL_FILE]: savedFile() });
        const result = await loadModelFile(plugin);
        expect(result.status).toBe("loaded");
        expect(result.file.model.name).toBe("电商订单系统");
        expect(plugin.loadCalls).toBe(1);
    });

    it("clears SiYuan's session cache before reading so a deleted file reads as empty", async () => {
        const plugin = fakePlugin();
        plugin.data[MODEL_FILE] = savedFile(); // stale cache from another window
        const result = await loadModelFile(plugin);
        expect(result.status).toBe("empty");
        expect(MODEL_FILE in plugin.data).toBe(false);
    });

    it("can keep the cache when explicitly asked", async () => {
        const plugin = fakePlugin();
        plugin.data[MODEL_FILE] = savedFile();
        // Simulates SiYuan resolving to its cached value on a failed read.
        plugin.loadImpl = async () => plugin.data[MODEL_FILE];
        const result = await loadModelFile(plugin, { clearCache: false });
        expect(result.status).toBe("loaded");
        expect(result.file.rev).toBe(3);
    });

    it("rejects with a StorageError when loadData throws a kernel-style rejection", async () => {
        const plugin = fakePlugin();
        plugin.loadImpl = async () => {
            throw { code: 410, msg: "plugin destroyed", data: null };
        };
        await expect(loadModelFile(plugin)).rejects.toMatchObject({
            name: "StorageError",
            code: 410
        });
        await expect(loadModelFile(plugin)).rejects.toThrow(/plugin destroyed/);
    });

    it("times out a load that never settles", async () => {
        const plugin = fakePlugin();
        plugin.loadImpl = () => new Promise(() => undefined);
        const error = await loadModelFile(plugin, { timeoutMs: 25 }).catch((err: unknown) => err);
        expect(error).toBeInstanceOf(StorageError);
        expect((error as StorageError).code).toBe("E_TIMEOUT");
        expect((error as StorageError).message).toContain("读取模型文件超时");
    });
});

describe("saveModelFile", () => {
    it("writes the file and accepts a zero kernel code", async () => {
        const plugin = fakePlugin();
        const file = savedFile();
        await saveModelFile(plugin, file);
        expect(plugin.saveCalls).toBe(1);
        expect(plugin.files[MODEL_FILE]).toEqual(file);
    });

    it("throws when the kernel response code is non-zero", async () => {
        const plugin = fakePlugin();
        plugin.saveImpl = async () => ({ code: -1, msg: "disk full", data: null });
        await expect(saveModelFile(plugin, savedFile())).rejects.toMatchObject({
            name: "StorageError",
            code: -1
        });
        await expect(saveModelFile(plugin, savedFile())).rejects.toThrow(/disk full/);
    });

    it("throws when the response has no numeric code or is not an object", async () => {
        const plugin = fakePlugin();
        plugin.saveImpl = async () => undefined;
        await expect(saveModelFile(plugin, savedFile())).rejects.toMatchObject({ code: "E_BAD_RESPONSE" });
        plugin.saveImpl = async () => ({ msg: "weird" });
        await expect(saveModelFile(plugin, savedFile())).rejects.toThrow(/缺少 code/);
        plugin.saveImpl = async () => "ok";
        await expect(saveModelFile(plugin, savedFile())).rejects.toMatchObject({ code: "E_BAD_RESPONSE" });
    });

    it("converts a rejected save promise into a StorageError", async () => {
        const plugin = fakePlugin();
        plugin.saveImpl = async () => {
            throw { code: 403, msg: "read-only session", data: null };
        };
        await expect(saveModelFile(plugin, savedFile())).rejects.toMatchObject({ code: 403 });
    });

    it("times out a save that never settles", async () => {
        const plugin = fakePlugin();
        plugin.saveImpl = () => new Promise(() => undefined);
        const error = await saveModelFile(plugin, savedFile(), { timeoutMs: 25 }).catch((err: unknown) => err);
        expect(error).toBeInstanceOf(StorageError);
        expect((error as StorageError).code).toBe("E_TIMEOUT");
        expect((error as StorageError).message).toContain("保存模型文件超时");
    });
});

describe("nextModelFile", () => {
    it("increments rev and stamps updatedAt", () => {
        const previous = createEmptyModelFile();
        const model = validModel();
        const next = nextModelFile(previous, model, new Date("2026-12-16T04:30:00.000Z"));
        expect(next).toEqual({
            schemaVersion: 1,
            rev: 1,
            updatedAt: "2026-12-16T04:30:00.000Z",
            model
        });
    });

    it("honours a higher minimumRev (another window saved in between)", () => {
        const next = nextModelFile(savedFile(validModel(), 2), validModel(), new Date("2026-12-16T04:30:00.000Z"), 7);
        expect(next.rev).toBe(8);
    });
});

describe("model JSON backup helpers", () => {
    it("round-trips through serializeModelFile and parseImportedModelJson", () => {
        const file = savedFile(validModel(), 5, "2026-12-16T04:00:00.000Z");
        const text = serializeModelFile(file);
        expect(text.endsWith("\n")).toBe(true);
        expect(text).toContain('"schemaVersion": 1');
        const imported = parseImportedModelJson(text);
        // A backup import restarts rev so the next save bumps from disk state.
        expect(imported).toEqual({
            schemaVersion: 1,
            rev: 0,
            updatedAt: "",
            model: file.model
        });
    });

    it("accepts a bare model JSON object", () => {
        const model = validModel();
        const imported = parseImportedModelJson(JSON.stringify({ name: model.name, contexts: model.contexts }));
        expect(imported.model.name).toBe("电商订单系统");
        expect(imported.model.contexts).toHaveLength(2);
        expect(imported.model.aggregates).toEqual([]);
        expect(imported.rev).toBe(0);
    });

    it("rejects empty, non-JSON and non-model input with E_IMPORT", () => {
        for (const text of ["", "   ", "{broken", "42", "[]", '{"foo":1}', '{"model": 3}']) {
            let error: unknown;
            try {
                parseImportedModelJson(text);
            } catch (err) {
                error = err;
            }
            expect(error).toBeInstanceOf(StorageError);
            expect((error as StorageError).code).toBe("E_IMPORT");
        }
    });
});

describe("withTimeout", () => {
    it("resolves with the value when the promise settles in time", async () => {
        await expect(withTimeout(Promise.resolve("ok"), 50, "op")).resolves.toBe("ok");
    });

    it("rejects with E_TIMEOUT when the promise stays pending", async () => {
        await expect(withTimeout(new Promise(() => undefined), 15, "op")).rejects.toMatchObject({
            code: "E_TIMEOUT"
        });
    });
});
