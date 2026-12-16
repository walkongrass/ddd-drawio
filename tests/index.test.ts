import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
    openTab: vi.fn((..._args: unknown[]) => Promise.resolve()),
    commands: new Map<string, () => void>(),
    topBarCallbacks: [] as (() => void)[]
}));

vi.mock("siyuan", () => {
    class Plugin {
        app = { appId: "test" };
        name = "ddd-drawio";
        i18n: Record<string, string> = {};
        addIcons(): void {}
        addTopBar(options: { callback: () => void }): void {
            hoisted.topBarCallbacks.push(options.callback);
        }
        addTab(): void {}
        addCommand(options: { langKey: string; callback: () => void }): void {
            hoisted.commands.set(options.langKey, options.callback);
        }
    }
    return { Plugin, openTab: hoisted.openTab };
});

vi.mock("@/stores/modelStore", () => ({
    createModelStore: () => ({
        load: async () => undefined,
        flush: async () => undefined,
        dispose: () => undefined
    })
}));

vi.mock("@/ui/ModelPanel.svelte", () => ({ default: {} }));
vi.mock("@/index.scss", () => ({}));

import DddDrawioPlugin from "@/index";
import { consumeExportRequest, resetExportBus } from "@/stores/exportBus";

const PANEL_CUSTOM = {
    id: "ddd-drawiodddDrawioPanel",
    icon: "iconDdd",
    title: "DDD 建模",
    data: {}
};

describe("plugin entries", () => {
    let plugin: DddDrawioPlugin;

    beforeEach(async () => {
        hoisted.openTab.mockClear();
        hoisted.commands.clear();
        hoisted.topBarCallbacks.length = 0;
        resetExportBus();
        plugin = new DddDrawioPlugin({} as never);
        await plugin.onload();
    });

    afterEach(() => {
        plugin.onunload();
    });

    it("registers the open + export commands and the top bar entry", () => {
        expect([...hoisted.commands.keys()]).toEqual(["openPanel", "exportDrawio"]);
        expect(hoisted.topBarCallbacks).toHaveLength(1);
    });

    it("top bar and openPanel command open the unique panel tab with custom.data = {}", () => {
        hoisted.topBarCallbacks[0]();
        hoisted.commands.get("openPanel")?.();
        expect(hoisted.openTab).toHaveBeenCalledTimes(2);
        for (const call of hoisted.openTab.mock.calls) {
            // SiYuan matches an existing custom tab by deep-equality of custom.data;
            // a missing data (undefined) never matches a restored tab and duplicates it.
            expect(call[0]).toEqual({ app: expect.anything(), custom: PANEL_CUSTOM });
        }
    });

    it("export command requests the export dialog right after opening the panel", async () => {
        hoisted.commands.get("exportDrawio")?.();
        expect(hoisted.openTab).toHaveBeenCalledTimes(1);
        expect(hoisted.openTab.mock.calls[0][0]).toEqual({ app: expect.anything(), custom: PANEL_CUSTOM });
        // The mounted panel consumes the pending request on mount or via the bus listener.
        expect(consumeExportRequest()).toBe(true);
        expect(consumeExportRequest()).toBe(false);
    });
});
