import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
    commandHotkeys: new Map<string, string | null>(),
    openTab: vi.fn((..._args: unknown[]) => Promise.resolve()),
    commands: new Map<string, () => void>(),
    topBarCallbacks: [] as (() => void)[],
    icons: [] as string[],
    tabs: [] as { type: string; init?: unknown; destroy?: unknown }[],
    loadGate: null as Promise<void> | null,
    frontend: "desktop" as "desktop" | "desktop-window" | "mobile" | "browser-desktop" | "browser-mobile",
    fetchSyncPost: vi.fn(async (..._args: unknown[]) => ({ code: 0, msg: "", data: { plugins: [] } })),
    mount: vi.fn((..._args: unknown[]) => ({ component: true })),
    unmount: vi.fn()
}));

vi.mock("svelte", () => ({ mount: hoisted.mount, unmount: hoisted.unmount }));

vi.mock("siyuan", () => {
    class Plugin {
        app = { appId: "test" };
        name = "ddd-drawio";
        i18n: Record<string, string> = JSON.parse(readFileSync("i18n/zh_CN.json", "utf8")) as Record<string, string>;
        addIcons(svg: string): void {
            hoisted.icons.push(svg);
        }
        addTopBar(options: { callback: () => void }): void {
            hoisted.topBarCallbacks.push(options.callback);
        }
        addTab(options: { type: string; init?: unknown; destroy?: unknown }): void {
            hoisted.tabs.push(options);
        }
        addCommand(options: { langKey: string; callback: () => void; hotkey?: string }): void {
            hoisted.commands.set(options.langKey, options.callback);
            hoisted.commandHotkeys.set(options.langKey, options.hotkey ?? null);
        }
    }
    return {
        Plugin,
        openTab: hoisted.openTab,
        getFrontend: () => hoisted.frontend,
        fetchSyncPost: hoisted.fetchSyncPost
    };
});

vi.mock("@/stores/modelStore", () => ({
    createModelStore: () => ({
        load: async () => {
            if (hoisted.loadGate) {
                await hoisted.loadGate;
            }
            return undefined;
        },
        flush: async () => undefined,
        dispose: () => undefined
    })
}));

vi.mock("@/ui/ModelPanel.svelte", () => ({ default: {} }));
vi.mock("@/index.scss", () => ({}));

import UmlClassDiagramPlugin from "@/index";
import { consumeExportRequest, resetExportBus } from "@/stores/exportBus";

const PANEL_CUSTOM = {
    id: "ddd-drawioumlClassPanel",
    icon: "iconUmlClass",
    title: "UML-DDD",
    data: {}
};

describe("plugin entries", () => {
    let plugin: UmlClassDiagramPlugin;

    beforeEach(async () => {
        hoisted.openTab.mockClear();
        hoisted.commands.clear();
        hoisted.topBarCallbacks.length = 0;
        hoisted.icons.length = 0;
        hoisted.tabs.length = 0;
        hoisted.loadGate = null;
        hoisted.frontend = "desktop";
        hoisted.fetchSyncPost.mockClear();
        hoisted.mount.mockClear();
        hoisted.unmount.mockClear();
        resetExportBus();
        plugin = new UmlClassDiagramPlugin({} as never);
        await plugin.onload();
    });

    afterEach(() => {
        plugin.onunload();
    });

    it("registers the open + export + line-style commands and the top bar entry", () => {
        // 0.11.0 §24.5 (AC-410 / AC-411): three line-style commands; only 「设为直线」 has ⌘L.
        expect([...hoisted.commandHotkeys.entries()]).toEqual([
            ["openPanel", null],
            ["exportDrawio", null],
            ["cmdLineStyleAuto", null],
            ["cmdLineStyleStraight", "⌘L"],
            ["cmdLineStyleBend", null]
        ]);
        expect(hoisted.topBarCallbacks).toHaveLength(1);
        expect(hoisted.icons).toHaveLength(1);
        expect(hoisted.icons[0]).toContain('id="iconUmlClass"');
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

    it("F7 (AC-184e): registers the panel tab type and entries before the initial workspace load settles", async () => {
        // SiYuan restores the previous session's tabs while plugins are still starting: the restored
        // UML-DDD tab must already find the tab factory, otherwise it sticks on SiYuan's
        // "plugin tab unavailable" placeholder (no panel, no load-avoid toast).
        const fresh = new UmlClassDiagramPlugin({} as never);
        let release: () => void = () => {};
        hoisted.loadGate = new Promise<void>((resolve) => {
            release = resolve;
        });
        hoisted.commands.clear();
        hoisted.topBarCallbacks.length = 0;
        hoisted.icons.length = 0;
        hoisted.tabs.length = 0;

        const pending = fresh.onload();
        // `onload()` is still awaiting store.load(): the tab type, top bar icon and commands are already in.
        expect(hoisted.tabs.map((tab) => tab.type)).toEqual(["umlClassPanel"]);
        expect(typeof hoisted.tabs[0].init).toBe("function");
        expect(hoisted.icons).toHaveLength(1);
        expect(hoisted.topBarCallbacks).toHaveLength(1);
        expect([...hoisted.commands.keys()]).toEqual([
            "openPanel",
            "exportDrawio",
            "cmdLineStyleAuto",
            "cmdLineStyleStraight",
            "cmdLineStyleBend"
        ]);

        release();
        await pending;
        fresh.onunload();
    });

    it("v1.13 §22.4.2: creates the update controller with getFrontend() and passes it as the optional update prop", async () => {
        hoisted.frontend = "desktop-window";
        const fresh = new UmlClassDiagramPlugin({} as never);
        hoisted.commands.clear();
        hoisted.topBarCallbacks.length = 0;
        hoisted.icons.length = 0;
        hoisted.tabs.length = 0;
        await fresh.onload();
        expect(hoisted.tabs.map((tab) => tab.type)).toEqual(["umlClassPanel"]);

        const element = { style: {} };
        (hoisted.tabs[0].init as (custom: unknown) => void)({ element });
        expect(element.style).toEqual({ position: "relative" });
        expect(hoisted.mount).toHaveBeenCalledTimes(1);
        const call = hoisted.mount.mock.calls[0] as unknown as [unknown, { target: unknown; props: Record<string, any> }];
        expect(call[1].props.store).toBeDefined();
        const update = call[1].props.update;
        expect(typeof update.check).toBe("function");
        expect(typeof update.update).toBe("function");
        expect(typeof update.consumeSuccessNotice).toBe("function");

        // The controller posts to the kernel with the actual frontend value.
        await update.check();
        expect(hoisted.fetchSyncPost).toHaveBeenCalledWith("/api/bazaar/getUpdatedPackage", {
            frontend: "desktop-window"
        });

        // Every mounted panel receives the same controller instance.
        const second = { style: {} };
        (hoisted.tabs[0].init as (custom: unknown) => void)({ element: second });
        const call2 = hoisted.mount.mock.calls[1] as unknown as [unknown, { props: Record<string, any> }];
        expect(call2[1].props.update).toBe(update);
        fresh.onunload();
    });
});
