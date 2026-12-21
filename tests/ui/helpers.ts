import { readFileSync } from "node:fs";
import { render } from "@testing-library/svelte";
import { setMessages } from "@/i18n";
import type { PluginUpdateController } from "@/model/pluginUpdate";
import type { Model } from "@/model/uml/types";
import type { PluginLike } from "@/model/uml/storage";
import { createModelStore } from "@/stores/modelStore";
import ModelPanel from "@/ui/ModelPanel.svelte";
import type { SaveDeps } from "@/ui/saveFile";

export const zhMessages = JSON.parse(readFileSync("i18n/zh_CN.json", "utf8")) as Record<string, string>;
export const enMessages = JSON.parse(readFileSync("i18n/en_US.json", "utf8")) as Record<string, string>;

export function useZh(): void {
    setMessages(zhMessages, "zh_CN");
}

export function useEn(): void {
    setMessages(enMessages, "en_US");
}

export const FIXED_NOW = new Date("2026-12-16T08:30:00.000Z");
/** Storage paths of the seeded single-project workspace (0.2.0 layout, #40). */
export const LEGACY_PROJECT_ID = "prj-legacy";
export const LEGACY_PROJECT_FILE = `projects/${LEGACY_PROJECT_ID}.json`;
export const INDEX_FILE = "index.json";

export interface FakePlugin extends PluginLike {
    files: Record<string, unknown>;
    data: Record<string, unknown>;
    saveCalls: number;
    /** true fails every write; a function fails only the writes it matches (e.g. one path). */
    failSave: boolean | ((name: string, content: unknown) => boolean);
    /** Optional full override for a write (used to hold a save in flight in tests). */
    saveImpl: ((name: string, content: unknown) => Promise<unknown>) | null;
}

export function fakePlugin(initial: Record<string, unknown> = {}): FakePlugin {
    const plugin: FakePlugin = {
        files: { ...initial },
        data: {},
        saveCalls: 0,
        failSave: false,
        saveImpl: null,
        async loadData(name: string): Promise<unknown> {
            return structuredClone(plugin.files[name]);
        },
        async saveData(name: string, content: unknown): Promise<unknown> {
            plugin.saveCalls += 1;
            const failed = typeof plugin.failSave === "function" ? plugin.failSave(name, content) : plugin.failSave;
            if (failed) {
                return { code: -1, msg: "disk full" };
            }
            if (plugin.saveImpl) {
                return plugin.saveImpl(name, content);
            }
            plugin.files[name] = structuredClone(content);
            plugin.data[name] = structuredClone(content);
            return { code: 0, msg: "", data: null };
        },
        async removeData(name: string): Promise<unknown> {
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

export interface MountOptions {
    model?: Model;
    lang?: "zh_CN" | "en_US";
    debounceMs?: number;
    plugin?: FakePlugin;
    saveDeps?: SaveDeps;
    now?: () => Date;
    /** v1.13 §22.4: optional bazaar update controller passed to ModelPanel. */
    update?: PluginUpdateController;
}

export async function mountPanel(options: MountOptions = {}) {
    if (options.lang === "en_US") {
        useEn();
    } else {
        useZh();
    }
    const plugin = options.plugin ?? fakePlugin();
    if (options.model) {
        // Seed a v4 single-project workspace: index.json + projects/prj-legacy.json.
        const createdAt = "2026-12-16T08:00:00.000Z";
        plugin.files[INDEX_FILE] = {
            schemaVersion: 4,
            rev: 1,
            activeProjectId: LEGACY_PROJECT_ID,
            projects: [{ id: LEGACY_PROJECT_ID, name: options.model.name ?? "", createdAt }]
        };
        plugin.files[LEGACY_PROJECT_FILE] = {
            schemaVersion: 4,
            rev: 1,
            updatedAt: createdAt,
            model: structuredClone(options.model)
        };
    }
    const store = createModelStore(plugin, {
        debounceMs: options.debounceMs ?? 5,
        now: () => FIXED_NOW
    });
    await store.load();
    const rendered = render(ModelPanel, {
        props: { store, saveDeps: options.saveDeps, now: options.now ?? (() => FIXED_NOW), update: options.update }
    });
    return { ...rendered, store, plugin };
}

export function byTestId(container: HTMLElement, id: string): HTMLElement {
    const element = container.querySelector(`[data-testid="${id}"]`);
    if (!element) {
        throw new Error(`test id not found: ${id}`);
    }
    return element as HTMLElement;
}

export function queryByTestId(container: HTMLElement, id: string): HTMLElement | null {
    return container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
}

export function svgTexts(container: HTMLElement): string[] {
    return Array.from(container.querySelectorAll(".uml-diagram text")).map((el) => (el.textContent ?? "").trim());
}

export function wait(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
