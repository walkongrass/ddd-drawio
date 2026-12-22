import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setMessages } from "@/i18n";
import { layoutConflicts } from "@/model/drawio/avoidance";
import { createSampleModel } from "@/model/uml/sample";
import {
    INDEX_FILE,
    LEGACY_PROJECT_ID,
    projectFile,
    type PluginLike,
    type ProjectSummary,
    type WorkspaceIndexFile
} from "@/model/uml/storage";
import type { Classifier, Model, ModelFile, PackageNode } from "@/model/uml/types";
import { createModelStore } from "@/stores/modelStore";

// ---------------------------------------------------------------------------
// Harness (same shape as tests/stores/modelStore.test.ts)
// ---------------------------------------------------------------------------

const NOW = new Date("2026-12-17T06:00:00.000Z");
const now = (): Date => NOW;
const NOW_ISO = "2026-12-17T06:00:00.000Z";
const SEED_AT = "2026-12-16T08:00:00.000Z";

interface FakePlugin extends PluginLike {
    files: Record<string, unknown>;
    saveLog: { name: string; content: unknown }[];
    failSave: ((name: string, content: unknown) => boolean) | null;
}

function fakePlugin(initial: Record<string, unknown> = {}): FakePlugin {
    const plugin: FakePlugin = {
        files: structuredClone(initial),
        saveLog: [],
        failSave: null,
        async loadData(name: string): Promise<unknown> {
            return structuredClone(plugin.files[name]);
        },
        async saveData(name: string, content: unknown): Promise<unknown> {
            plugin.saveLog.push({ name, content: structuredClone(content) });
            if (plugin.failSave && plugin.failSave(name, content)) {
                return { code: -1, msg: "disk full" };
            }
            plugin.files[name] = structuredClone(content);
            return { code: 0, msg: "", data: null };
        },
        async removeData(name: string): Promise<unknown> {
            if (!(name in plugin.files)) {
                return { code: 404, msg: "not found", data: null };
            }
            delete plugin.files[name];
            return { code: 0, msg: "", data: null };
        }
    };
    return plugin;
}

interface SeedProject {
    id: string;
    name: string;
    model?: Model;
    rev?: number;
    updatedAt?: string;
}

function seedWorkspace(projects: SeedProject[], activeProjectId: string): Record<string, unknown> {
    const files: Record<string, unknown> = {
        [INDEX_FILE]: {
            schemaVersion: 4,
            rev: 1,
            activeProjectId,
            projects: projects.map(
                (project): ProjectSummary => ({ id: project.id, name: project.name, createdAt: SEED_AT })
            )
        } satisfies WorkspaceIndexFile
    };
    for (const project of projects) {
        const model = structuredClone(project.model ?? createSampleModel());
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

function readProject(plugin: FakePlugin, id: string): ModelFile {
    return plugin.files[projectFile(id)] as ModelFile;
}

/** Names of project-file writes only (switching projects legitimately rewrites index.json / index.bak.json). */
function projectWrites(plugin: FakePlugin): string[] {
    return plugin.saveLog.map((entry) => entry.name).filter((name) => name.startsWith("projects/"));
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** AC-184-style old project: a manual package over the auto flow + a manual node over its sibling. */
function conflictingSample(name = "旧工程"): Model {
    const model = createSampleModel();
    model.name = name;
    model.layout = {
        packages: { "pkg-product": { x: 386, y: 28 } },
        classifiers: { "n-order": { x: 16, y: 126 } }
    };
    return model;
}

/** Legal manual layout: opening it must not write anything. */
function legalSample(name = "合法工程"): Model {
    const model = createSampleModel();
    model.name = name;
    model.layout = { packages: { "pkg-order": { x: 900, y: 420 } } };
    return model;
}

const CONFLICTING_LAYOUT = {
    classifiers: { "n-order": { x: 16, y: 150 } },
    packages: { "pkg-product": { x: 386, y: -132 } }
};
const CONFLICTING_MOVED = ["node:n-order", "pkg:pkg-product"];

function cls(id: string, name: string, packageId: string | null = null): Classifier {
    return { id, kind: "class", packageId, name, abstract: false, attributes: [], methods: [] };
}

// ---------------------------------------------------------------------------
// §17.9 按需加载：每个工程在加载 / 打开时各做一次默认模式避让并写回（幂等）
// ---------------------------------------------------------------------------

beforeEach(() => {
    setMessages({}, "zh_CN");
});

afterEach(() => {
    setMessages({}, "");
});

describe("modelStore — §17.9 load-time avoidance (startup active project)", () => {
    it("load() legalises an overlapping active project once, writes it back with rev + 1 and reports the moved keys", async () => {
        const plugin = fakePlugin(seedWorkspace([{ id: "prj-a", name: "旧工程", model: conflictingSample(), rev: 3 }], "prj-a"));
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();

        // Exactly ONE write: the project file with rev + 1; the index is untouched.
        expect(plugin.saveLog).toHaveLength(1);
        expect(plugin.saveLog[0].name).toBe(projectFile("prj-a"));
        const disk = readProject(plugin, "prj-a");
        expect(disk.schemaVersion).toBe(4);
        expect(disk.rev).toBe(4);
        expect(disk.updatedAt).toBe(NOW_ISO);
        expect(disk.model.layout).toEqual(CONFLICTING_LAYOUT);
        expect(layoutConflicts(disk.model)).toEqual([]);

        const state = store.getState();
        expect(state.dirty).toBe(false);
        expect(state.error).toBe("");
        expect(state.file).toEqual(disk);
        expect(state.savedAt).toBe(NOW_ISO);

        // Moved keys are exposed once for the panel's avoidToast (names resolved against the model).
        expect(store.consumeAvoidMoved()).toEqual(CONFLICTING_MOVED);
        expect(store.consumeAvoidMoved()).toEqual([]);
        store.dispose();
    });

    it("peekAvoidMoved() returns a non-destructive copy of the pending moves; consumeAvoidMoved() still clears them (F7 / AC-184e)", async () => {
        const plugin = fakePlugin(seedWorkspace([{ id: "prj-a", name: "旧工程", model: conflictingSample(), rev: 3 }], "prj-a"));
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();

        // Repeated peeks return the same pending keys and never clear them; the result is a copy.
        const peeked = store.peekAvoidMoved();
        expect(peeked).toEqual(CONFLICTING_MOVED);
        peeked.push("node:tampered");
        expect(store.peekAvoidMoved()).toEqual(CONFLICTING_MOVED);
        expect(store.peekAvoidMoved()).toEqual(CONFLICTING_MOVED);

        // Consuming (the panel does this only once the toast is really shown) clears peek too.
        expect(store.consumeAvoidMoved()).toEqual(CONFLICTING_MOVED);
        expect(store.peekAvoidMoved()).toEqual([]);
        expect(store.consumeAvoidMoved()).toEqual([]);
        expect(store.peekAvoidMoved()).toEqual([]);
        store.dispose();
    });

    it("is idempotent: a second store instance loading the same files writes nothing, keeps rev / bytes and reports no moved keys", async () => {
        const plugin = fakePlugin(seedWorkspace([{ id: "prj-a", name: "旧工程", model: conflictingSample(), rev: 3 }], "prj-a"));
        const first = createModelStore(plugin, { debounceMs: 1000, now });
        await first.load();
        first.dispose();
        const layoutAfterFirst = JSON.stringify(readProject(plugin, "prj-a").model.layout);
        const savesAfterFirst = plugin.saveLog.length;

        const second = createModelStore(plugin, { debounceMs: 1000, now });
        await second.load();
        expect(plugin.saveLog).toHaveLength(savesAfterFirst);
        const disk = readProject(plugin, "prj-a");
        expect(disk.rev).toBe(4);
        expect(JSON.stringify(disk.model.layout)).toBe(layoutAfterFirst);
        expect(second.consumeAvoidMoved()).toEqual([]);
        expect(second.getState().dirty).toBe(false);
        expect(layoutConflicts(second.getState().file.model)).toEqual([]);
        second.dispose();
    });

    it("a legal manual layout and a pure-auto project are left byte-identical: no write, no rev, no moved keys", async () => {
        const plugin = fakePlugin(
            seedWorkspace(
                [
                    { id: "prj-a", name: "合法工程", model: legalSample(), rev: 7 },
                    { id: "prj-b", name: "自动工程", model: createSampleModel(), rev: 2 }
                ],
                "prj-a"
            )
        );
        const before = structuredClone(plugin.files);
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();
        expect(plugin.saveLog).toHaveLength(0);
        expect(plugin.files).toEqual(before);
        expect(store.getState().file.rev).toBe(7);
        expect(store.consumeAvoidMoved()).toEqual([]);

        // Switching to the pure-auto project: no project-file write, no report (only the index's active pointer changes).
        expect((await store.switchProject("prj-b")).ok).toBe(true);
        expect(projectWrites(plugin)).toEqual([]);
        expect(store.consumeAvoidMoved()).toEqual([]);
        expect(readProject(plugin, "prj-b").rev).toBe(2);
        store.dispose();
    });

    it("keeps the legalised model in memory (dirty + error) when the write-back fails, and retry persists it with rev + 1", async () => {
        const plugin = fakePlugin(seedWorkspace([{ id: "prj-a", name: "旧工程", model: conflictingSample(), rev: 3 }], "prj-a"));
        plugin.failSave = (name) => name === projectFile("prj-a");
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();

        let state = store.getState();
        expect(state.dirty).toBe(true);
        expect(state.error).toContain("disk full");
        expect(state.savedAt).toBe("");
        // In-memory model is already legal; disk still holds the legacy conflicting file.
        expect(state.file.model.layout).toEqual(CONFLICTING_LAYOUT);
        expect(layoutConflicts(state.file.model)).toEqual([]);
        expect(readProject(plugin, "prj-a").rev).toBe(3);
        expect(store.consumeAvoidMoved()).toEqual(CONFLICTING_MOVED);

        plugin.failSave = null;
        expect(await store.flush()).toBe(true);
        state = store.getState();
        expect(state.dirty).toBe(false);
        expect(state.error).toBe("");
        const disk = readProject(plugin, "prj-a");
        expect(disk.rev).toBe(4);
        expect(disk.updatedAt).toBe(NOW_ISO);
        expect(disk.model.layout).toEqual(CONFLICTING_LAYOUT);
        expect(layoutConflicts(disk.model)).toEqual([]);
        store.dispose();
    });
});

describe("modelStore — §17.9 on-demand opens (switch / legacy migration / copy / delete-activation)", () => {
    it("switchProject() legalises the opened project once (rev + 1, one write) and re-opening later is a no-op", async () => {
        const plugin = fakePlugin(
            seedWorkspace(
                [
                    { id: "prj-a", name: "甲", model: legalSample("甲"), rev: 1 },
                    { id: "prj-b", name: "乙", model: conflictingSample("乙"), rev: 5 },
                    { id: "prj-c", name: "丙", model: legalSample("丙"), rev: 1 }
                ],
                "prj-a"
            )
        );
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();
        expect(plugin.saveLog).toHaveLength(0);
        expect(store.consumeAvoidMoved()).toEqual([]);

        expect((await store.switchProject("prj-b")).ok).toBe(true);
        // Only prj-b's project file was written (the active prj-a was clean → no flush write; the index
        // updates its active pointer): rev 5 → 6.
        expect(projectWrites(plugin)).toEqual([projectFile("prj-b")]);
        const diskB = readProject(plugin, "prj-b");
        expect(diskB.rev).toBe(6);
        expect(diskB.updatedAt).toBe(NOW_ISO);
        expect(diskB.model.layout).toEqual(CONFLICTING_LAYOUT);
        expect(layoutConflicts(diskB.model)).toEqual([]);
        expect(store.getState().file.rev).toBe(6);
        expect(store.getState().dirty).toBe(false);
        expect(store.getState().savedAt).toBe(NOW_ISO);
        expect(store.consumeAvoidMoved()).toEqual(CONFLICTING_MOVED);
        expect(store.consumeAvoidMoved()).toEqual([]);

        // Away and back: the reopened project is already legal → zero project writes, no report, byte-identical file.
        const bytes = JSON.stringify(diskB);
        expect((await store.switchProject("prj-a")).ok).toBe(true);
        expect(projectWrites(plugin)).toHaveLength(1);
        expect(store.consumeAvoidMoved()).toEqual([]);
        expect((await store.switchProject("prj-b")).ok).toBe(true);
        expect(projectWrites(plugin)).toHaveLength(1);
        expect(JSON.stringify(readProject(plugin, "prj-b"))).toBe(bytes);
        expect(store.consumeAvoidMoved()).toEqual([]);
        expect(store.getState().file.rev).toBe(6);
        store.dispose();
    });

    it("legacy model.json migration with overlaps: prj-legacy is migrated, then legalised and saved with legacy rev + 1", async () => {
        const legacyModel = conflictingSample("订单系统");
        const raw = { schemaVersion: 3, rev: 41, updatedAt: "2026-12-15T10:00:00.000Z", model: legacyModel };
        const plugin = fakePlugin({ "model.json": structuredClone(raw) });
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();

        const state = store.getState();
        expect(state.activeProjectId).toBe(LEGACY_PROJECT_ID);
        expect(state.dirty).toBe(false);
        expect(state.error).toBe("");
        // Migration wrote rev 41 (as-is), then load-time legalisation wrote rev 42.
        const disk = readProject(plugin, LEGACY_PROJECT_ID);
        expect(disk.rev).toBe(42);
        expect(disk.updatedAt).toBe(NOW_ISO);
        expect(disk.model.name).toBe("订单系统");
        expect(disk.model.layout).toEqual(CONFLICTING_LAYOUT);
        expect(layoutConflicts(disk.model)).toEqual([]);
        expect(state.file).toEqual(disk);
        expect(state.savedAt).toBe(NOW_ISO);
        expect(store.consumeAvoidMoved()).toEqual(CONFLICTING_MOVED);
        // model.json is never touched.
        expect(plugin.files["model.json"]).toEqual(raw);
        store.dispose();

        // Re-opening (fresh workspace read from the migrated files) writes nothing.
        const saves = plugin.saveLog.length;
        const reopened = createModelStore(plugin, { debounceMs: 1000, now });
        await reopened.load();
        expect(plugin.saveLog).toHaveLength(saves);
        expect(reopened.consumeAvoidMoved()).toEqual([]);
        expect(readProject(plugin, LEGACY_PROJECT_ID).rev).toBe(42);
        reopened.dispose();
    });

    it("copyProject() of a non-active conflicting source legalises the copied initial model at rev 1 and leaves the source file untouched", async () => {
        const plugin = fakePlugin(
            seedWorkspace(
                [
                    { id: "prj-a", name: "甲", model: legalSample("甲"), rev: 1 },
                    { id: "prj-b", name: "乙", model: conflictingSample("乙"), rev: 5 }
                ],
                "prj-a"
            )
        );
        const sourceBefore = JSON.stringify(readProject(plugin, "prj-b"));
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();
        expect(plugin.saveLog).toHaveLength(0);

        const res = await store.copyProject("prj-b");
        expect(res.ok).toBe(true);
        const copyId = res.id!;
        const disk = readProject(plugin, copyId);
        expect(disk.rev).toBe(1);
        expect(disk.model.name).toBe("乙 副本");
        expect(disk.model.layout).toEqual(CONFLICTING_LAYOUT);
        expect(layoutConflicts(disk.model)).toEqual([]);
        // The non-active source was only read (never opened) → its file keeps its legacy layout / rev.
        expect(JSON.stringify(readProject(plugin, "prj-b"))).toBe(sourceBefore);
        expect(store.getState().activeProjectId).toBe(copyId);
        expect(store.getState().dirty).toBe(false);
        expect(store.consumeAvoidMoved()).toEqual(CONFLICTING_MOVED);
        expect(store.consumeAvoidMoved()).toEqual([]);

        // Copying the (now active, already legal) copy is a plain clone: no moved keys, identical layout.
        const again = await store.copyProject(copyId);
        expect(again.ok).toBe(true);
        expect(store.consumeAvoidMoved()).toEqual([]);
        expect(readProject(plugin, again.id!).model.layout).toEqual(CONFLICTING_LAYOUT);
        expect(readProject(plugin, again.id!).rev).toBe(1);
        store.dispose();
    });

    it("deleteProject(active) legalises the neighbour it activates on open (rev + 1, one write) and reports the moved keys", async () => {
        const plugin = fakePlugin(
            seedWorkspace(
                [
                    { id: "prj-a", name: "甲", model: legalSample("甲"), rev: 1 },
                    { id: "prj-b", name: "乙", model: conflictingSample("乙"), rev: 5 }
                ],
                "prj-a"
            )
        );
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();
        expect(store.consumeAvoidMoved()).toEqual([]);

        expect((await store.deleteProject("prj-a")).ok).toBe(true);
        expect(store.getState().activeProjectId).toBe("prj-b");
        const diskB = readProject(plugin, "prj-b");
        expect(diskB.rev).toBe(6);
        expect(diskB.updatedAt).toBe(NOW_ISO);
        expect(diskB.model.layout).toEqual(CONFLICTING_LAYOUT);
        expect(layoutConflicts(diskB.model)).toEqual([]);
        expect(store.getState().file.rev).toBe(6);
        expect(store.getState().dirty).toBe(false);
        expect(store.consumeAvoidMoved()).toEqual(CONFLICTING_MOVED);
        expect(store.consumeAvoidMoved()).toEqual([]);
        store.dispose();
    });
});

describe("modelStore — §17.9 nested nested context / negative world coordinates / AC-197 on open", () => {
    it("nested nested context overlap on open: legalised overrides are written back and the reopened file is idempotent", async () => {
        const packages: PackageNode[] = [
            { id: "outer", parentId: null, name: "外" },
            { id: "inner", parentId: "outer", name: "内" }
        ];
        const model: Model = {
            name: "嵌套",
            packages,
            classifiers: [cls("m1", "M1", "outer"), cls("m2", "M2", "outer")],
            relations: [],
            layout: { classifiers: { m1: { x: 16, y: 34 }, m2: { x: 16, y: 50 } } }
        };
        const plugin = fakePlugin(seedWorkspace([{ id: "prj-n", name: "嵌套", model, rev: 2 }], "prj-n"));
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();
        expect(plugin.saveLog).toHaveLength(1);
        const disk = readProject(plugin, "prj-n");
        expect(disk.rev).toBe(3);
        expect(disk.model.layout).toEqual({ classifiers: { m2: { x: 16, y: 106 }, m1: { x: 16, y: 178 } } });
        expect(layoutConflicts(disk.model)).toEqual([]);
        expect(store.consumeAvoidMoved()).toEqual(["node:m2", "node:m1"]);
        store.dispose();

        const saves = plugin.saveLog.length;
        const reopened = createModelStore(plugin, { debounceMs: 1000, now });
        await reopened.load();
        expect(plugin.saveLog).toHaveLength(saves);
        expect(reopened.consumeAvoidMoved()).toEqual([]);
        reopened.dispose();
    });

    it("negative world coordinates on open: the yielded root node keeps negative coordinates (page shift normalises) and the write-back is idempotent", async () => {
        const model: Model = {
            name: "负坐标",
            packages: [{ id: "p", parentId: null, name: "限界上下文P" }],
            classifiers: [cls("r1", "R1"), cls("r2", "R2")],
            relations: [],
            layout: { classifiers: { r1: { x: -200, y: -100 }, r2: { x: -120, y: -100 } } }
        };
        const plugin = fakePlugin(seedWorkspace([{ id: "prj-neg", name: "负坐标", model, rev: 9 }], "prj-neg"));
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();
        expect(plugin.saveLog).toHaveLength(1);
        const disk = readProject(plugin, "prj-neg");
        expect(disk.rev).toBe(10);
        expect(disk.model.layout).toEqual({ classifiers: { r1: { x: -200, y: -100 }, r2: { x: -120, y: -172 } } });
        expect(layoutConflicts(disk.model)).toEqual([]);
        expect(store.consumeAvoidMoved()).toEqual(["node:r2"]);
        store.dispose();

        const saves = plugin.saveLog.length;
        const reopened = createModelStore(plugin, { debounceMs: 1000, now });
        await reopened.load();
        expect(plugin.saveLog).toHaveLength(saves);
        expect(reopened.consumeAvoidMoved()).toEqual([]);
        reopened.dispose();
    });

    it("AC-197 on open: manual bounded context p1 + manual node b + auto nodes → only b yields, p1 keeps its override", async () => {
        const model: Model = {
            name: "AC-197",
            packages: [{ id: "p1", parentId: null, name: "限界上下文P" }],
            classifiers: [cls("a", "订单 Order", "p1"), cls("b", "订单行 OrderItem", "p1"), cls("c", "客户 Customer", "p1")],
            relations: [],
            layout: { packages: { p1: { x: 400, y: 28 } }, classifiers: { b: { x: 16, y: 122 } } }
        };
        const plugin = fakePlugin(seedWorkspace([{ id: "prj-v19", name: "AC-197", model, rev: 1 }], "prj-v19"));
        const store = createModelStore(plugin, { debounceMs: 1000, now });
        await store.load();
        const disk = readProject(plugin, "prj-v19");
        expect(disk.rev).toBe(2);
        expect(disk.model.layout).toEqual({
            packages: { p1: { x: 400, y: 28 } },
            classifiers: { b: { x: 16, y: 194 } }
        });
        expect(layoutConflicts(disk.model)).toEqual([]);
        expect(store.consumeAvoidMoved()).toEqual(["node:b"]);
        store.dispose();
    });
});
