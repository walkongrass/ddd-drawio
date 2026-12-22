import { mount, unmount } from "svelte";
import { Plugin, getFrontend, openTab, type Custom, type TPluginDataChangeReason } from "siyuan";
import "./index.scss";
import { setMessages, t } from "@/i18n";
import { createPluginUpdateController, type PluginUpdateController } from "@/model/pluginUpdate";
import { requestExport } from "@/stores/exportBus";
import { dispatchLineStyleCommand } from "@/ui/commandBus";
import { createModelStore, type ModelStore } from "@/stores/modelStore";
import ModelPanel from "@/ui/ModelPanel.svelte";
import { PLUGIN_VERSION } from "@/version";

const TAB_TYPE = "umlClassPanel";
const ICON_SVG = `<symbol id="iconUmlClass" viewBox="0 0 32 32">
<path fill="currentColor" d="M5 4h22a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zm1 3v1h20V7H6zm-1 9h11a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V17a1 1 0 0 1 1-1zm1 3v1h9v-1H6zm0 4v1h9v-1H6zm15-7h5a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1zm1 3v1h3v-1h-3z"/>
</symbol>`;

/**
 * UML Class Diagram → Draw.io plugin.
 *
 * Loads model.json through the shared model store and mounts the modelling
 * panel (tree · live class diagram preview · property form) inside a single
 * SiYuan tab. Entries: top bar icon + command palette ("open panel" /
 * "export .drawio").
 */
export default class UmlClassDiagramPlugin extends Plugin {
    private store!: ModelStore;
    private updateController!: PluginUpdateController;
    private readonly mountedTabs = new Map<Custom, ReturnType<typeof mount>>();

    private readonly onWindowBlur = (): void => {
        void this.store?.flush();
    };

    private readonly onVisibilityChange = (): void => {
        if (document.visibilityState === "hidden") {
            void this.store?.flush();
        }
    };

    private readonly onBeforeUnload = (): void => {
        void this.store?.flush();
    };

    async onload(): Promise<void> {
        setMessages(this.i18n as Record<string, string>, window.siyuan?.config?.lang);
        this.store = createModelStore(this);
        // v1.13 §22.4.2: bazaar update check / update controller, created once
        // per plugin instance and handed to every panel as the optional `update`
        // prop. frontend follows SiYuan's actual value (desktop / desktop-window
        // / browser-desktop; the panel is desktop only).
        this.updateController = createPluginUpdateController({
            currentVersion: PLUGIN_VERSION,
            frontend: getFrontend()
        });
        // v1.8 §17.9 (0.5.0 F7): register the panel tab type (and the other entries) BEFORE awaiting the
        // initial workspace load. SiYuan restores the previous session's tabs right after the plugins
        // start loading; when the restore runs while `store.load()` is still in flight, the custom tab
        // must already find this plugin's model factory — otherwise it stays stuck on SiYuan's
        // "plugin tab unavailable" placeholder and the restored panel (and its load-avoidance toast)
        // never appears. The panel mounted during that window renders the empty state briefly; the
        // store publishes the loaded workspace as soon as `load()` settles (the panel's load-avoid
        // toast effect waits for `storeState.loaded`).
        this.addIcons(ICON_SVG);
        this.registerTab();
        this.addTopBar({
            icon: "iconUmlClass",
            title: t("topBarTitle", "UML-DDD"),
            callback: () => this.openPanel()
        });
        this.addCommand({ langKey: "openPanel", callback: () => this.openPanel() });
        this.addCommand({
            langKey: "exportDrawio",
            callback: () => {
                this.openPanel();
                requestExport();
            }
        });
        // 0.11.0 §24.5 (AC-410–AC-415): the three「连线样式」commands appear in SiYuan's
        // 设置 → 快捷键 and command palette; only 「设为直线」 carries the default ⌘L
        // (different scope from the editor's Ctrl+L, so they do not collide). Guards live in
        // the mounted panel's controller — silent no-op when the class diagram has no single
        // relation selected (AC-413 / AC-414).
        this.addCommand({ langKey: "cmdLineStyleAuto", callback: () => dispatchLineStyleCommand("auto") });
        this.addCommand({ langKey: "cmdLineStyleStraight", hotkey: "⌘L", callback: () => dispatchLineStyleCommand("straight") });
        this.addCommand({ langKey: "cmdLineStyleBend", callback: () => dispatchLineStyleCommand("bend") });

        window.addEventListener("blur", this.onWindowBlur);
        document.addEventListener("visibilitychange", this.onVisibilityChange);
        window.addEventListener("beforeunload", this.onBeforeUnload);

        await this.store.load();
    }

    onunload(): void {
        window.removeEventListener("blur", this.onWindowBlur);
        document.removeEventListener("visibilitychange", this.onVisibilityChange);
        window.removeEventListener("beforeunload", this.onBeforeUnload);
        // Best effort: plugin teardown has a 5s shared budget; never await here.
        void this.store?.flush();
        this.store?.dispose();
    }

    /**
     * SiYuan 3.9: when a plugin's petal storage file changes, the kernel pushes
     * `reloadPlugin` with `dataChangePlugins=[<name>]` to the other frontends
     * (`overwrite`, from `putFile` / `removeFile`) or to every frontend (`sync`,
     * after a sync merge). A plugin that does NOT override this hook is
     * unloaded and loaded again to apply the change (`shouldReloadOnDataChange`
     * checks `onDataChanged === Plugin.prototype.onDataChanged`); the reload
     * tears the instance down while the already-mounted panel keeps its old
     * store, whose `saveData` then fails with "Plugin lifecycle has ended".
     * Overriding the hook makes SiYuan call it instead of reloading, so this
     * instance and its panel stay alive.
     *
     * Semantics: deliberately a no-op. The writing frontend is excluded from
     * its own `overwrite` push, so this only runs for changes made elsewhere
     * (another window / browser tab, or a cross-device sync merge). Unsaved
     * in-memory edits must never be discarded or overwritten by an external
     * change, and reloading the workspace here could also yank this window to
     * another window's active project. The data stays untouched; on the next
     * save the store reacts on its own:
     * - the active project file keeps its per-project rev chain (a newer rev on
     *   disk is detected -> last-write-wins + the conflict notice);
     * - index.json is always updated read-modify-write, so projects added,
     *   renamed or activated by another window are preserved.
     */
    onDataChanged(_reason?: TPluginDataChangeReason): void {
        // Intentional no-op; see the contract comment above.
    }

    private openPanel(): void {
        void openTab({
            app: this.app,
            custom: {
                id: this.name + TAB_TYPE,
                icon: "iconUmlClass",
                title: t("panelTitle", "UML-DDD"),
                // SiYuan matches an existing custom tab by deep-equality of
                // custom.data (a restored tab's data is `{}`), so passing an
                // empty object keeps panel opens single-instance; omitting
                // data (undefined) never matches and spawns duplicate tabs.
                data: {}
            }
        }).catch((error) => {
            console.error("[ddd-drawio] failed to open panel tab", error);
        });
    }

    private registerTab(): void {
        const plugin = this;
        this.addTab({
            type: TAB_TYPE,
            init(custom: Custom) {
                const element = custom.element as HTMLElement;
                element.style.position = "relative";
                const component = mount(ModelPanel, {
                    target: element,
                    props: {
                        store: plugin.store,
                        lang: window.siyuan?.config?.lang,
                        update: plugin.updateController
                    }
                });
                plugin.mountedTabs.set(custom, component);
            },
            destroy(this: Custom) {
                const component = plugin.mountedTabs.get(this);
                if (component) {
                    void unmount(component);
                    plugin.mountedTabs.delete(this);
                }
            }
        });
    }
}
