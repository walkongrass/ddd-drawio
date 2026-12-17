import { mount, unmount } from "svelte";
import { Plugin, openTab, type Custom } from "siyuan";
import "./index.scss";
import { setMessages, t } from "@/i18n";
import { requestExport } from "@/stores/exportBus";
import { createModelStore, type ModelStore } from "@/stores/modelStore";
import ModelPanel from "@/ui/ModelPanel.svelte";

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
