import { beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { setMessages } from "@/i18n";
import { createSampleModel } from "@/model/uml/sample";
import { INDEX_FILE, projectFile, type PluginLike, type WorkspaceIndexFile } from "@/model/uml/storage";
import { createEmptyModel } from "@/model/uml/types";
import { createModelStore } from "@/stores/modelStore";

const zhMessages = JSON.parse(readFileSync("i18n/zh_CN.json", "utf8")) as Record<string, string>;

const SEED_AT = "2026-12-16T08:00:00.000Z";

/** Mutable test clock so coalesce windows (< 1000ms) are deterministic. */
let clockMs = new Date("2026-12-22T10:00:00.000Z").getTime();
const now = (): Date => new Date(clockMs);
const tick = (ms: number): void => {
    clockMs += ms;
};

interface FakePlugin extends PluginLike {
    files: Record<string, unknown>;
}

function fakePlugin(initial: Record<string, unknown> = {}): FakePlugin {
    return {
        files: structuredClone(initial),
        async loadData(name: string): Promise<unknown> {
            return structuredClone((this as unknown as FakePlugin).files[name]);
        },
        async saveData(name: string, content: unknown): Promise<unknown> {
            (this as unknown as FakePlugin).files[name] = structuredClone(content);
            return { code: 0, msg: "", data: null };
        },
        async removeData(name: string): Promise<void> {
            delete (this as unknown as FakePlugin).files[name];
        }
    };
}

function seedWorkspace(projects: { id: string; name: string }[], activeId: string): Record<string, unknown> {
    const index: WorkspaceIndexFile = {
        schemaVersion: 4,
        rev: 1,
        activeProjectId: activeId,
        projects: projects.map((project) => ({ ...project, createdAt: SEED_AT }))
    };
    const files: Record<string, unknown> = { [INDEX_FILE]: index };
    for (const project of projects) {
        files[projectFile(project.id)] = {
            schemaVersion: 4,
            rev: 1,
            updatedAt: SEED_AT,
            model: createEmptyModel(project.name)
        };
    }
    return files;
}

async function loadedStore(files: Record<string, unknown> = seedWorkspace([{ id: "prj-a", name: "工程A" }], "prj-a")) {
    const plugin = fakePlugin(files);
    const store = createModelStore(plugin, { debounceMs: 5, now });
    await store.load();
    return { plugin, store };
}

beforeEach(() => {
    setMessages(zhMessages);
    clockMs = new Date("2026-12-22T10:00:00.000Z").getTime();
});

describe("modelStore — undo / redo snapshot stack (0.11.0 §24.2)", () => {
    it("update pushes the previous model; undo restores it and redo re-applies (dirty + debounced save)", async () => {
        const { plugin, store } = await loadedStore();
        store.update((m) => {
            m.name = "第一步";
        });
        tick(10);
        store.update((m) => {
            m.name = "第二步";
        });
        expect(store.getState().file.model.name).toBe("第二步");
        expect(store.canUndo()).toBe(true);

        expect(store.undo()).toBe(true);
        expect(store.getState().file.model.name).toBe("第一步");
        expect(store.canRedo()).toBe(true);
        expect(store.canUndo()).toBe(true);

        expect(store.undo()).toBe(true);
        expect(store.getState().file.model.name).toBe("工程A");
        expect(store.canUndo()).toBe(false);
        expect(store.undo()).toBe(false);

        expect(store.redo()).toBe(true);
        expect(store.getState().file.model.name).toBe("第一步");
        expect(store.redo()).toBe(true);
        expect(store.getState().file.model.name).toBe("第二步");
        expect(store.canRedo()).toBe(false);
        expect(store.redo()).toBe(false);

        // Undo marks dirty and the debounced save persists the restored model.
        expect(store.undo()).toBe(true);
        expect(store.getState().dirty).toBe(true);
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(store.getState().dirty).toBe(false);
        const saved = plugin.files[projectFile("prj-a")] as { model: { name: string }; rev: number };
        expect(saved.model.name).toBe("第一步");
        // One debounced save fired (each schedule reset the timer): rev went 1 → 2.
        expect(saved.rev).toBe(2);
        store.dispose();
    });

    it("no-change commits do not push a step (AC-389)", async () => {
        const { store } = await loadedStore();
        store.update((m) => {
            m.name = "改名";
        });
        expect(store.canUndo()).toBe(true);
        const revisionBefore = 1;
        store.update(() => {
            // mutator that changes nothing
        });
        store.update((m) => {
            const first = m.classifiers[0];
            void first; // touches nothing
        });
        expect(store.canUndo()).toBe(true);
        expect(store.getState().dirty).toBe(true);
        // Undo brings back the pre-"改名" model; a second undo has nothing (the no-change edits never pushed).
        expect(store.undo()).toBe(true);
        expect(store.getState().file.model.name).toBe("工程A");
        expect(store.canUndo()).toBe(false);
        void revisionBefore;
        store.dispose();
    });

    it("coalesce: same key within 1000ms merges into one step; different keys and timeouts split (AC-388)", async () => {
        const { store } = await loadedStore();
        store.update(
            (m) => {
                m.name = "a";
            },
            { coalesce: "model:name" }
        );
        tick(300);
        store.update(
            (m) => {
                m.name = "ab";
            },
            { coalesce: "model:name" }
        );
        tick(300);
        store.update(
            (m) => {
                m.name = "abc";
            },
            { coalesce: "model:name" }
        );
        // Three writes, one step: a single undo returns to the pre-typing name.
        expect(store.undo()).toBe(true);
        expect(store.getState().file.model.name).toBe("工程A");
        expect(store.canUndo()).toBe(false);
        expect(store.redo()).toBe(true);
        expect(store.getState().file.model.name).toBe("abc");

        // Timeout (> 1000ms) closes the group: the next same-key write is a new step.
        tick(1500);
        store.update(
            (m) => {
                m.name = "abcd";
            },
            { coalesce: "model:name" }
        );
        expect(store.undo()).toBe(true);
        expect(store.getState().file.model.name).toBe("abc");
        expect(store.canUndo()).toBe(true);
        store.dispose();
    });

    it("endCoalesce and non-key updates close the open coalesce group", async () => {
        const { store } = await loadedStore();
        store.update(
            (m) => {
                m.name = "a";
            },
            { coalesce: "model:name" }
        );
        tick(100);
        store.endCoalesce();
        tick(100);
        store.update(
            (m) => {
                m.name = "ab";
            },
            { coalesce: "model:name" }
        );
        // Two steps: the blur ended the first group.
        expect(store.undo()).toBe(true);
        expect(store.getState().file.model.name).toBe("a");
        expect(store.undo()).toBe(true);
        expect(store.getState().file.model.name).toBe("工程A");

        // A non-key update also closes the next open group.
        store.update((m) => {
            m.name = "x";
        });
        tick(100);
        store.update(
            (m) => {
                m.name = "xy";
            },
            { coalesce: "model:name" }
        );
        expect(store.undo()).toBe(true);
        expect(store.getState().file.model.name).toBe("x");
        store.dispose();
    });

    it("undo / redo close open coalesce groups; any new edit clears the redo stack (AC-392)", async () => {
        const { store } = await loadedStore();
        store.update((m) => {
            m.name = "一步";
        });
        tick(50);
        store.update((m) => {
            m.name = "两步";
        });
        expect(store.undo()).toBe(true);
        // A fresh edit after undo clears redo.
        store.update((m) => {
            m.name = "新编辑";
        });
        expect(store.canRedo()).toBe(false);
        expect(store.undo()).toBe(true);
        expect(store.getState().file.model.name).toBe("一步");

        // Redo path then a same-key write starts a new group (no merge into re-applied entries):
        // redo restores 新编辑, the typed edit is its own step, undo returns to it.
        store.redo();
        tick(50);
        store.update(
            (m) => {
                m.name = "新编辑!";
            },
            { coalesce: "model:name" }
        );
        expect(store.undo()).toBe(true);
        expect(store.getState().file.model.name).toBe("新编辑");
        store.dispose();
    });

    it("history is capped at 50 steps, dropping the oldest (AC-390)", async () => {
        const { store } = await loadedStore();
        for (let i = 1; i <= 60; i += 1) {
            const value = `${i}`;
            store.update((m) => {
                m.name = value;
            });
            tick(5);
        }
        expect(store.getState().file.model.name).toBe("60");
        let undos = 0;
        while (store.canUndo()) {
            expect(store.undo()).toBe(true);
            undos += 1;
        }
        expect(undos).toBe(50);
        // Oldest surviving step restores "10" (steps 1..9 were dropped).
        expect(store.getState().file.model.name).toBe("10");
        store.dispose();
    });

    it("replaceModel (clear / load sample) is undoable", async () => {
        const { store } = await loadedStore();
        const sample = createSampleModel();
        sample.name = "工程A";
        store.replaceModel(sample);
        expect(store.getState().file.model.classifiers.length).toBeGreaterThan(0);
        expect(store.undo()).toBe(true);
        expect(store.getState().file.model.classifiers).toHaveLength(0);
        expect(store.redo()).toBe(true);
        expect(store.getState().file.model.classifiers.length).toBe(sample.classifiers.length);
        store.dispose();
    });

    it("project operations clear both stacks: switch / create / copy / delete / list rename / load (AC-391)", async () => {
        const files = seedWorkspace(
            [
                { id: "prj-a", name: "工程A" },
                { id: "prj-b", name: "工程B" }
            ],
            "prj-a"
        );
        const { store } = await loadedStore(files);
        store.update((m) => {
            m.name = "改动";
        });
        expect(store.canUndo()).toBe(true);

        await store.switchProject("prj-b");
        expect(store.canUndo()).toBe(false);
        expect(store.canRedo()).toBe(false);

        store.update((m) => {
            m.name = "B改动";
        });
        await store.createProject();
        expect(store.canUndo()).toBe(false);

        store.update((m) => {
            m.name = "C改动";
        });
        const copy = await store.copyProject(store.getState().activeProjectId);
        expect(copy.ok).toBe(true);
        expect(store.canUndo()).toBe(false);

        store.update((m) => {
            m.name = "D改动";
        });
        const del = await store.deleteProject(store.getState().activeProjectId);
        expect(del.ok).toBe(true);
        expect(store.canUndo()).toBe(false);

        store.update((m) => {
            m.name = "E改动";
        });
        const renamed = await store.renameProject("prj-a", "改名A");
        expect(renamed.ok).toBe(true);
        expect(store.canUndo()).toBe(false);

        // A fresh load also clears.
        store.update((m) => {
            m.name = "F改动";
        });
        await store.load();
        expect(store.canUndo()).toBe(false);
        expect(store.canRedo()).toBe(false);
        store.dispose();
    });

    it("undo after an edit inside the coalesce window of a same-key group does not merge across undo", async () => {
        const { store } = await loadedStore();
        store.update(
            (m) => {
                m.name = "a";
            },
            { coalesce: "model:name" }
        );
        tick(1200);
        store.update(
            (m) => {
                m.name = "ab";
            },
            { coalesce: "model:name" }
        );
        expect(store.undo()).toBe(true);
        expect(store.getState().file.model.name).toBe("a");
        // Typing again right away must NOT merge into the older surviving group below.
        store.update(
            (m) => {
                m.name = "ab2";
            },
            { coalesce: "model:name" }
        );
        expect(store.undo()).toBe(true);
        expect(store.getState().file.model.name).toBe("a");
        store.dispose();
    });

    it("undo / redo keep the active project untouched when stacks are empty (no-op)", async () => {
        const { store } = await loadedStore();
        expect(store.undo()).toBe(false);
        expect(store.redo()).toBe(false);
        expect(store.getState().dirty).toBe(false);
        store.dispose();
    });
});
