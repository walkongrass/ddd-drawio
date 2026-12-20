import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setMessages } from "@/i18n";
import { useCaseLayoutConflicts } from "@/model/drawio/useCaseAvoidance";
import { computeUseCaseLayout } from "@/model/drawio/useCaseLayout";
import { createSampleProjectModel } from "@/model/uml/sample";
import { INDEX_FILE, projectFile, type PluginLike, type ProjectSummary, type WorkspaceIndexFile } from "@/model/uml/storage";
import type { Model, ModelFile } from "@/model/uml/types";
import { createModelStore } from "@/stores/modelStore";
import { avoidMovedList, avoidToastText } from "@/ui/avoid";

const ZH = JSON.parse(readFileSync("i18n/zh_CN.json", "utf8")) as Record<string, string>;

const NOW = new Date("2026-12-20T09:00:00.000Z");
const SEED_AT = "2026-12-16T08:00:00.000Z";

interface FakePlugin extends PluginLike {
    files: Record<string, unknown>;
    saveLog: { name: string; content: unknown }[];
}

function fakePlugin(initial: Record<string, unknown> = {}): FakePlugin {
    const plugin: FakePlugin = {
        files: structuredClone(initial),
        saveLog: [],
        async loadData(name: string): Promise<unknown> {
            return structuredClone(plugin.files[name]);
        },
        async saveData(name: string, content: unknown): Promise<unknown> {
            plugin.saveLog.push({ name, content: structuredClone(content) });
            plugin.files[name] = structuredClone(content);
            return { code: 0, msg: "", data: null };
        },
        async removeData(name: string): Promise<unknown> {
            if (name in plugin.files) {
                delete plugin.files[name];
            }
            return { code: 0, msg: "", data: null };
        }
    };
    return plugin;
}

/** Sample project + appended boundary sb-second 支付系统 with member uc-b 扣款 overridden onto sb-shop (I4). */
function conflictedModel(): Model {
    const model = createSampleProjectModel();
    const uc = model.useCase!;
    uc.boundaries.push({ id: "sb-second", name: "支付系统" });
    uc.useCases.push({ id: "uc-b", name: "扣款", boundaryId: "sb-second" });
    const shop = computeUseCaseLayout(uc).boundaryBoxes["sb-shop"];
    uc.layout = { useCases: { "uc-b": { x: shop.x + 20, y: shop.y + 60 } } };
    return model;
}

function seedWorkspace(projects: Array<{ id: string; name: string; model: Model; rev?: number }>, activeProjectId: string): Record<string, unknown> {
    const files: Record<string, unknown> = {
        [INDEX_FILE]: {
            schemaVersion: 4,
            rev: 1,
            activeProjectId,
            projects: projects.map((project): ProjectSummary => ({ id: project.id, name: project.name, createdAt: SEED_AT }))
        } satisfies WorkspaceIndexFile
    };
    for (const project of projects) {
        const model = structuredClone(project.model);
        model.name = project.name;
        files[projectFile(project.id)] = {
            schemaVersion: 4,
            rev: project.rev ?? 1,
            updatedAt: SEED_AT,
            model
        } satisfies ModelFile;
    }
    return files;
}

beforeEach(() => {
    setMessages(ZH, "zh_CN");
});

afterEach(() => {
    setMessages({}, "zh_CN");
});

describe("modelStore — use case load-time avoidance (§20.5.3)", () => {
    it("legalises a conflicting use case layout on load, writes back rev + 1, reports the moved boundary, and is idempotent", async () => {
        const plugin = fakePlugin(seedWorkspace([{ id: "prj-1", name: "订单", model: conflictedModel(), rev: 3 }], "prj-1"));
        const store = createModelStore(plugin, { debounceMs: 5, now: () => NOW });
        await store.load();

        const state = store.getState();
        expect(useCaseLayoutConflicts(state.file.model.useCase)).toEqual([]);
        expect(state.file.rev).toBe(4);
        expect(state.file.model.useCase!.layout?.useCases?.["uc-b"]).toBeDefined();
        // class layout was already legal → only the use case solver moved something
        const moved = store.consumeAvoidMoved();
        expect(moved).toContain("boundary:sb-second");
        expect(moved.every((key) => key === "boundary:sb-second")).toBe(true);
        expect(store.consumeAvoidMoved()).toEqual([]);
        // persisted legalised model
        const onDisk = plugin.files[projectFile("prj-1")] as ModelFile;
        expect(onDisk.rev).toBe(4);
        expect(useCaseLayoutConflicts(onDisk.model.useCase)).toEqual([]);
        // toast text reports the boundary name (spec §20.5.3 example)
        expect(avoidToastText(onDisk.model, moved)).toBe(
            "已自动避让重叠：支付系统 移到最近空位（位置已保存、导出同步；「重置布局」可恢复自动布局）"
        );
        expect(avoidMovedList(onDisk.model, moved)).toEqual(["支付系统"]);

        // second load: no conflicts, no write, no notice
        const savesBefore = plugin.saveLog.length;
        const second = createModelStore(plugin, { debounceMs: 5, now: () => NOW });
        await second.load();
        expect(second.peekAvoidMoved()).toEqual([]);
        expect(second.getState().file.rev).toBe(4);
        expect(plugin.saveLog.length).toBe(savesBefore);
    });

    it("leaves a conflict-free project untouched (no write, no pending moves)", async () => {
        const plugin = fakePlugin(seedWorkspace([{ id: "prj-1", name: "订单", model: createSampleProjectModel(), rev: 2 }], "prj-1"));
        const store = createModelStore(plugin, { debounceMs: 5, now: () => NOW });
        await store.load();
        expect(store.peekAvoidMoved()).toEqual([]);
        expect(store.getState().file.rev).toBe(2);
        expect(plugin.saveLog).toEqual([]);
    });

    it("legalises the source model when copying a conflicted project", async () => {
        const plugin = fakePlugin(
            seedWorkspace(
                [
                    { id: "prj-a", name: "正常", model: createSampleProjectModel(), rev: 1 },
                    { id: "prj-b", name: "冲突", model: conflictedModel(), rev: 1 }
                ],
                "prj-a"
            )
        );
        const store = createModelStore(plugin, { debounceMs: 5, now: () => NOW });
        await store.load();
        const copied = await store.copyProject("prj-b");
        expect(copied.ok).toBe(true);
        const state = store.getState();
        expect(useCaseLayoutConflicts(state.file.model.useCase)).toEqual([]);
        expect(store.consumeAvoidMoved()).toContain("boundary:sb-second");
        const onDisk = plugin.files[projectFile(copied.id!)] as ModelFile;
        expect(useCaseLayoutConflicts(onDisk.model.useCase)).toEqual([]);
    });
});

describe("avoid.ts — use case moved names", () => {
    it("maps actor / boundary / usecase keys to plain display names in order (deduplicated by key)", () => {
        const model = createSampleProjectModel();
        expect(avoidMovedList(model, ["actor:ac-customer", "usecase:uc-order", "boundary:sb-shop", "actor:ac-customer"])).toEqual([
            "顾客",
            "下单",
            "电商订单系统"
        ]);
        expect(avoidMovedList(model, ["usecase:missing"])).toEqual([]);
    });
});
