import { readFileSync } from "node:fs";
import { render } from "@testing-library/svelte";
import { setMessages } from "@/i18n";
import type { Model } from "@/model/ddd/types";
import type { PluginLike } from "@/model/storage";
import { createModelStore, type ModelStore } from "@/stores/modelStore";
import ModelPanel from "@/ui/ModelPanel.svelte";
import type { SaveDeps } from "@/ui/saveFile";

export const zhMessages = JSON.parse(readFileSync("i18n/zh_CN.json", "utf8")) as Record<string, string>;
export const enMessages = JSON.parse(readFileSync("i18n/en_US.json", "utf8")) as Record<string, string>;

/** Switches the plugin i18n (and labels locale) to zh-CN. */
export function useZh(): void {
    setMessages(zhMessages, "zh_CN");
}

/** Switches the plugin i18n (and labels locale) to en-US. */
export function useEn(): void {
    setMessages(enMessages, "en_US");
}

export interface FakePlugin extends PluginLike {
    files: Record<string, unknown>;
    data: Record<string, unknown>;
    saveCalls: number;
}

export function fakePlugin(initial: Record<string, unknown> = {}): FakePlugin {
    const plugin: FakePlugin = {
        files: { ...initial },
        data: {},
        saveCalls: 0,
        async loadData(name: string): Promise<unknown> {
            return structuredClone(plugin.files[name]);
        },
        async saveData(name: string, content: unknown): Promise<unknown> {
            plugin.saveCalls += 1;
            plugin.files[name] = structuredClone(content);
            plugin.data[name] = structuredClone(content);
            return { code: 0, msg: "", data: null };
        }
    };
    return plugin;
}

export interface MountPanelOptions {
    model?: Model;
    lang?: string;
    debounceMs?: number;
    now?: () => Date;
    saveDeps?: SaveDeps;
}

export const FIXED_NOW = new Date("2026-12-16T05:30:00.000Z");

/**
 * Mounts ModelPanel against a real model store backed by a fake plugin.
 * When `model` is given it is pre-written as model.json (rev 1).
 */
export async function mountPanel(options: MountPanelOptions = {}) {
    const plugin = fakePlugin();
    if (options.model) {
        plugin.files["model.json"] = {
            schemaVersion: 1,
            rev: 1,
            updatedAt: "2026-12-16T05:00:00.000Z",
            model: structuredClone(options.model)
        };
    }
    const store = createModelStore(plugin, {
        debounceMs: options.debounceMs ?? 5,
        now: options.now ?? (() => FIXED_NOW)
    });
    await store.load();
    const rendered = render(ModelPanel, {
        props: {
            store,
            lang: options.lang ?? "zh_CN",
            saveDeps: options.saveDeps,
            now: options.now
        }
    });
    return { store, plugin, rendered };
}

/** Small promise-based flush for async handlers (focusFormName awaits tick). */
export async function flush(times = 4): Promise<void> {
    for (let index = 0; index < times; index += 1) {
        await Promise.resolve();
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
}
