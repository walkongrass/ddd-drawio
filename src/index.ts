import { mount, unmount } from "svelte";
import { Plugin, openTab, type Custom } from "siyuan";
import "./index.scss";
import { setMessages, t } from "@/i18n";
import { requestExport } from "@/stores/exportBus";
import { createModelStore, type ModelStore } from "@/stores/modelStore";
import ModelPanel from "@/ui/ModelPanel.svelte";

const TAB_TYPE = "dddDrawioPanel";
const ICON_SVG = `<symbol id="iconDdd" viewBox="0 0 32 32">
<path fill="currentColor" d="M16 3.2 27.4 9.6v12.8L16 28.8 4.6 22.4V9.6L16 3.2zm0 2.3L7.1 10.6 16 15.6l8.9-5L16 5.5zm-9.2 7v9.4l8.4 4.7v-9.4l-8.4-4.7zm10.4 14.1 8.4-4.7v-9.4l-8.4 4.7v9.4z"/>
</symbol>`;

/**
 * DDD → Draw.io plugin.
 *
 * Loads model.json through the shared model store and mounts the modelling
 * panel (tree · live preview · property form) inside a single siyuan tab.
 * Entries: top bar icon + command palette ("open panel" / "export .drawio").
 */
export default class DddDrawioPlugin extends Plugin {
    private store!: ModelStore;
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
        await this.store.load();

        this.addIcons(ICON_SVG);
        this.registerTab();
        this.addTopBar({
            icon: "iconDdd",
            title: t("topBarTitle", "DDD 建模"),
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

        window.addEventListener("blur", this.onWindowBlur);
        document.addEventListener("visibilitychange", this.onVisibilityChange);
        window.addEventListener("beforeunload", this.onBeforeUnload);
    }

    onunload(): void {
        window.removeEventListener("blur", this.onWindowBlur);
        document.removeEventListener("visibilitychange", this.onVisibilityChange);
        window.removeEventListener("beforeunload", this.onBeforeUnload);
        // Best effort: plugin teardown has a 5s shared budget; never await here.
        void this.store?.flush();
        this.store?.dispose();
    }

    private openPanel(): void {
        void openTab({
            app: this.app,
            custom: {
                id: this.name + TAB_TYPE,
                icon: "iconDdd",
                title: t("panelTitle", "DDD 建模"),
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
                        lang: window.siyuan?.config?.lang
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
