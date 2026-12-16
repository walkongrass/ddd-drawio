import { fireEvent } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyModel, type Model } from "@/model/ddd/types";
import { buildDrawio } from "@/model/drawio/export";
import { createSampleModel } from "@/model/ddd/sample";
import { requestExport, resetExportBus } from "@/stores/exportBus";
import type { SaveDeps, WindowWithSavePicker } from "@/ui/saveFile";
import { FIXED_NOW, flush, mountPanel, useEn, useZh } from "./helpers";

function readBlob(blob: Blob): Promise<string> {
    if (typeof blob.text === "function") {
        return blob.text();
    }
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(blob);
    });
}

interface DownloadCall {
    fileName: string;
    blob: Blob;
}

function electronDownloadDeps(): { calls: DownloadCall[]; deps: SaveDeps } {
    const calls: DownloadCall[] = [];
    return {
        calls,
        deps: {
            isElectron: () => true,
            triggerDownload: (fileName: string, blob: Blob) => {
                calls.push({ fileName, blob });
            }
        }
    };
}

function contextsOnlyModel(name = "只有上下文"): Model {
    const model = createEmptyModel(name);
    model.contexts = [
        { id: "a", name: "订单", type: "CORE" },
        { id: "b", name: "库存", type: "SUPPORTING" }
    ];
    return model;
}

const dialog = (container: HTMLElement): HTMLElement | null =>
    container.querySelector('[data-testid="export-dialog"]') as HTMLElement | null;
const toastText = (container: HTMLElement): string =>
    container.querySelector('[data-testid="toast"]')?.textContent?.trim() ?? "";

describe("ModelPanel · export dialog (AC-06 / AC-08)", () => {
    beforeEach(() => {
        useZh();
        resetExportBus();
    });
    afterEach(() => resetExportBus());

    it("opens from the top bar button with live page summary, file name, legend option, save method and hints", async () => {
        const { rendered } = await mountPanel({ model: createSampleModel() });
        const { container } = rendered;
        const button = container.querySelector('[data-testid="export-button"]') as HTMLButtonElement;
        expect(button.disabled).toBe(false);
        expect(button.getAttribute("title")).toBeNull();

        await fireEvent.click(button);
        await flush();

        const dlg = dialog(container) as HTMLElement;
        expect(dlg).not.toBeNull();
        expect(dlg.getAttribute("role")).toBe("dialog");
        expect(dlg.getAttribute("aria-modal")).toBe("true");
        // initial focus moves into the dialog
        expect(document.activeElement).toBe(dlg);

        expect(dlg.querySelector('[data-testid="export-summary"] .ddd-export-summary-title')?.textContent?.trim()).toBe(
            "将导出以下页面 · 共 2 页"
        );
        const mapRow = dlg.querySelector('[data-testid="export-page-context-map"]');
        expect(mapRow?.textContent).toContain("上下文映射");
        expect(mapRow?.textContent).toContain("4 个上下文 · 4 条关系");
        const domainRow = dlg.querySelector('[data-testid="export-page-domain-model"]');
        expect(domainRow?.textContent).toContain("领域模型");
        expect(domainRow?.textContent).toContain("4 个上下文 · 5 个聚合 · 2 个领域服务 · 1 条引用");
        expect(dlg.querySelector('[data-testid="export-domain-empty-note"]')).toBeNull();

        const legend = dlg.querySelector('[data-testid="export-legend"]') as HTMLInputElement;
        expect(legend.checked).toBe(true);
        expect(dlg.textContent).toContain("包含图例");
        expect(dlg.textContent).toContain("（两页底部均附）");

        expect(dlg.querySelector('[data-testid="export-filename"]')?.textContent).toBe("电商订单系统.drawio");
        expect(dlg.textContent).toContain("系统「另存为」对话框");
        expect(dlg.textContent).toContain("预填文件名，目录由你选");
        expect(dlg.textContent).toContain("每次导出都按当前模型全量重新生成");
        expect(dlg.textContent).toContain("在 draw.io 中的手工调整不会回写");
        expect(dlg.querySelector('[data-testid="export-run"]')?.textContent).toBe("导出");
        expect(dlg.querySelector('[data-testid="export-cancel"]')?.textContent).toBe("取消");

        // Esc pressed inside the dialog (focus sits on the dialog element) bubbles to the panel and closes it without exporting
        await fireEvent.keyDown(dlg, { key: "Escape" });
        await flush();
        expect(dialog(container)).toBeNull();
    });

    it("closes via Cancel, ✕ and a mask click", async () => {
        const { rendered } = await mountPanel({ model: createSampleModel() });
        const { container } = rendered;
        const open = async (): Promise<void> => {
            await fireEvent.click(container.querySelector('[data-testid="export-button"]') as HTMLElement);
            await flush();
            expect(dialog(container)).not.toBeNull();
        };

        await open();
        await fireEvent.click(container.querySelector('[data-testid="export-cancel"]') as HTMLElement);
        expect(dialog(container)).toBeNull();

        await open();
        await fireEvent.click(container.querySelector('[data-testid="export-close"]') as HTMLElement);
        expect(dialog(container)).toBeNull();

        await open();
        const mask = container.querySelector(".ddd-mask") as HTMLElement;
        await fireEvent.click(mask, { target: mask });
        expect(dialog(container)).toBeNull();
    });

    it("shows one page and the domain-empty note for a contexts-only model", async () => {
        const { rendered } = await mountPanel({ model: contextsOnlyModel(), saveDeps: electronDownloadDeps().deps });
        const { container } = rendered;
        await fireEvent.click(container.querySelector('[data-testid="export-button"]') as HTMLElement);
        await flush();
        const dlg = dialog(container) as HTMLElement;
        expect(dlg.querySelector(".ddd-export-summary-title")?.textContent?.trim()).toBe("将导出以下页面 · 共 1 页");
        expect(dlg.querySelector('[data-testid="export-page-context-map"]')?.textContent).toContain("2 个上下文 · 0 条关系");
        expect(dlg.querySelector('[data-testid="export-page-domain-model"]')).toBeNull();
        expect(dlg.querySelector('[data-testid="export-domain-empty-note"]')?.textContent?.trim()).toBe(
            "领域模型暂无内容，本次仅导出 1 页"
        );
    });

    it("shows the sanitized file name in the dialog and falls back to ddd-model", async () => {
        const named = contextsOnlyModel('电商:订单/系统*?"<>|  v2');
        const first = await mountPanel({ model: named });
        await fireEvent.click(first.rendered.container.querySelector('[data-testid="export-button"]') as HTMLElement);
        await flush();
        expect(first.rendered.container.querySelector('[data-testid="export-filename"]')?.textContent).toBe(
            "电商 订单 系统 v2.drawio"
        );

        const dots = contextsOnlyModel("...");
        const second = await mountPanel({ model: dots });
        await fireEvent.click(second.rendered.container.querySelector('[data-testid="export-button"]') as HTMLElement);
        await flush();
        expect(second.rendered.container.querySelector('[data-testid="export-filename"]')?.textContent).toBe("ddd-model.drawio");
    });
});

describe("ModelPanel · export channel, toast and model safety (AC-07 / AC-08 / AC-10)", () => {
    beforeEach(() => {
        useZh();
        resetExportBus();
    });
    afterEach(() => resetExportBus());

    it("exports through the Electron anchor download with the chosen legend option and toasts", async () => {
        const { calls, deps } = electronDownloadDeps();
        const { store, rendered } = await mountPanel({ model: createSampleModel(), saveDeps: deps, now: () => FIXED_NOW });
        const { container } = rendered;
        const before = JSON.stringify(store.getState().file.model);

        await fireEvent.click(container.querySelector('[data-testid="export-button"]') as HTMLElement);
        await flush();
        // uncheck "include legend"
        const legend = container.querySelector('[data-testid="export-legend"]') as HTMLInputElement;
        expect(legend.checked).toBe(true);
        await fireEvent.click(legend);
        await flush();
        expect((container.querySelector('[data-testid="export-legend"]') as HTMLInputElement).checked).toBe(false);

        await fireEvent.click(container.querySelector('[data-testid="export-run"]') as HTMLElement);
        await flush(8);

        expect(calls).toHaveLength(1);
        expect(calls[0].fileName).toBe("电商订单系统.drawio");
        expect(calls[0].blob.type).toBe("application/xml;charset=utf-8");
        const expected = buildDrawio(createSampleModel(), { includeLegend: false, lang: "zh", now: FIXED_NOW }).xml;
        expect(await readBlob(calls[0].blob)).toBe(expected);
        expect(toastText(container)).toBe("已导出 电商订单系统.drawio（2 页）");
        expect(dialog(container)).toBeNull();
        // the model (and its saved/dirty state) is untouched by exporting
        expect(JSON.stringify(store.getState().file.model)).toBe(before);
        expect(store.getState().dirty).toBe(false);

        // reopening the dialog resets the legend option to its default (on)
        await fireEvent.click(container.querySelector('[data-testid="export-button"]') as HTMLElement);
        await flush();
        expect((container.querySelector('[data-testid="export-legend"]') as HTMLInputElement).checked).toBe(true);
        await fireEvent.click(container.querySelector('[data-testid="export-run"]') as HTMLElement);
        await flush(8);
        expect(calls).toHaveLength(2);
        expect(await readBlob(calls[1].blob)).toBe(
            buildDrawio(createSampleModel(), { includeLegend: true, lang: "zh", now: FIXED_NOW }).xml
        );
    });

    it("exports one page when the domain model is empty (1-page toast + 1 diagram)", async () => {
        const { calls, deps } = electronDownloadDeps();
        const { rendered } = await mountPanel({ model: contextsOnlyModel(), saveDeps: deps, now: () => FIXED_NOW });
        const { container } = rendered;
        await fireEvent.click(container.querySelector('[data-testid="export-button"]') as HTMLElement);
        await flush();
        await fireEvent.click(container.querySelector('[data-testid="export-run"]') as HTMLElement);
        await flush(8);

        expect(calls).toHaveLength(1);
        expect(calls[0].fileName).toBe("只有上下文.drawio");
        const xml = await readBlob(calls[0].blob);
        expect(xml.match(/<diagram /g)).toHaveLength(1);
        expect(xml).not.toContain('id="domain-model"');
        expect(toastText(container)).toBe("已导出 只有上下文.drawio（1 页）");
    });

    it("uses showSaveFilePicker outside Electron; busy state locks the dialog until it resolves", async () => {
        let resolveHandle: ((handle: { createWritable(): Promise<{ write(blob: Blob): Promise<void>; close(): Promise<void> }> }) => void) | null = null;
        const written: Blob[] = [];
        const closeSpy = vi.fn(async () => undefined);
        const picker = vi.fn(
            () =>
                new Promise<{ createWritable(): Promise<{ write(blob: Blob): Promise<void>; close(): Promise<void> }> }>((resolve) => {
                    resolveHandle = resolve;
                })
        );
        const deps: SaveDeps = {
            isElectron: () => false,
            picker: picker as unknown as WindowWithSavePicker["showSaveFilePicker"],
            triggerDownload: vi.fn()
        };
        const { rendered } = await mountPanel({ model: createSampleModel(), saveDeps: deps, now: () => FIXED_NOW });
        const { container } = rendered;
        await fireEvent.click(container.querySelector('[data-testid="export-button"]') as HTMLElement);
        await flush();
        await fireEvent.click(container.querySelector('[data-testid="export-run"]') as HTMLElement);
        await flush();

        expect(picker).toHaveBeenCalledTimes(1);
        const options = (picker.mock.calls[0] as unknown[])[0] as { suggestedName: string; types: Array<{ description: string; accept: Record<string, string[]> }> };
        expect(options.suggestedName).toBe("电商订单系统.drawio");
        expect(options.types[0].accept).toEqual({ "application/xml": [".drawio"] });
        // while the picker/save is in flight the dialog is locked
        const runButton = container.querySelector('[data-testid="export-run"]') as HTMLButtonElement;
        expect(runButton.disabled).toBe(true);
        expect(runButton.textContent).toBe("导出中…");
        expect(runButton.getAttribute("aria-busy")).toBe("true");
        expect((container.querySelector('[data-testid="export-cancel"]') as HTMLButtonElement).disabled).toBe(true);
        await fireEvent.keyDown(container.querySelector('[data-testid="export-dialog"]') as HTMLElement, { key: "Escape" });
        await flush();
        expect(dialog(container)).not.toBeNull();

        resolveHandle!({
            createWritable: async () => ({
                write: async (blob: Blob) => {
                    written.push(blob);
                },
                close: closeSpy
            })
        });
        await flush(8);

        expect(written).toHaveLength(1);
        expect(closeSpy).toHaveBeenCalledTimes(1);
        expect(await readBlob(written[0])).toBe(
            buildDrawio(createSampleModel(), { includeLegend: true, lang: "zh", now: FIXED_NOW }).xml
        );
        expect(dialog(container)).toBeNull();
        expect(toastText(container)).toBe("已导出 电商订单系统.drawio（2 页）");
    });

    it("treats a cancelled picker as not exported: no error, no toast, model unchanged", async () => {
        const picker = vi.fn(async () => {
            const error = new Error("aborted");
            error.name = "AbortError";
            throw error;
        });
        const deps: SaveDeps = {
            isElectron: () => false,
            picker: picker as unknown as WindowWithSavePicker["showSaveFilePicker"],
            triggerDownload: vi.fn()
        };
        const { store, rendered } = await mountPanel({ model: createSampleModel(), saveDeps: deps, now: () => FIXED_NOW });
        const { container } = rendered;
        const before = JSON.stringify(store.getState().file.model);
        await fireEvent.click(container.querySelector('[data-testid="export-button"]') as HTMLElement);
        await flush();
        await fireEvent.click(container.querySelector('[data-testid="export-run"]') as HTMLElement);
        await flush(8);

        expect(picker).toHaveBeenCalledTimes(1);
        expect(deps.triggerDownload).not.toHaveBeenCalled();
        // still open, no error block, no toast, button usable again
        expect(dialog(container)).not.toBeNull();
        expect(container.querySelector('[data-testid="export-error"]')).toBeNull();
        expect(toastText(container)).toBe("");
        expect((container.querySelector('[data-testid="export-run"]') as HTMLButtonElement).disabled).toBe(false);
        expect(JSON.stringify(store.getState().file.model)).toBe(before);
        // the user can still close the dialog afterwards
        await fireEvent.click(container.querySelector('[data-testid="export-cancel"]') as HTMLElement);
        expect(dialog(container)).toBeNull();
    });
});

describe("ModelPanel · export failure, retry and copy XML fallback (AC-09)", () => {
    beforeEach(() => {
        useZh();
        resetExportBus();
    });
    afterEach(() => {
        resetExportBus();
        vi.restoreAllMocks();
    });

    it("keeps the dialog and the model on failure, copies the XML and succeeds on retry", async () => {
        const calls: DownloadCall[] = [];
        let failNext = true;
        const deps: SaveDeps = {
            isElectron: () => true,
            triggerDownload: (fileName: string, blob: Blob) => {
                if (failNext) {
                    failNext = false;
                    throw new Error("磁盘已满");
                }
                calls.push({ fileName, blob });
            }
        };
        const writeText = vi.fn(async () => undefined);
        Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });

        const { store, rendered } = await mountPanel({ model: createSampleModel(), saveDeps: deps, now: () => FIXED_NOW });
        const { container } = rendered;
        const before = JSON.stringify(store.getState().file.model);

        await fireEvent.click(container.querySelector('[data-testid="export-button"]') as HTMLElement);
        await flush();
        await fireEvent.click(container.querySelector('[data-testid="export-run"]') as HTMLElement);
        await flush(8);

        // failure: dialog stays, error is shown, retry + copy XML offered, model untouched
        expect(dialog(container)).not.toBeNull();
        const errorBox = container.querySelector('[data-testid="export-error"]') as HTMLElement;
        expect(errorBox).not.toBeNull();
        expect(errorBox.textContent).toContain("导出失败：");
        expect(errorBox.textContent).toContain("磁盘已满");
        expect(container.querySelector('[data-testid="export-retry"]')).not.toBeNull();
        expect(container.querySelector('[data-testid="export-copy-xml"]')).not.toBeNull();
        expect(calls).toHaveLength(0);
        expect(JSON.stringify(store.getState().file.model)).toBe(before);

        // copy XML → clipboard gets the same document that would have been saved
        const expected = buildDrawio(createSampleModel(), { includeLegend: true, lang: "zh", now: FIXED_NOW }).xml;
        await fireEvent.click(container.querySelector('[data-testid="export-copy-xml"]') as HTMLElement);
        await flush(8);
        expect(writeText).toHaveBeenCalledTimes(1);
        expect(writeText).toHaveBeenCalledWith(expected);
        expect(toastText(container)).toBe("已复制 XML，可粘贴保存为 .drawio");

        // retry → succeeds, dialog closes, success toast
        await fireEvent.click(container.querySelector('[data-testid="export-retry"]') as HTMLElement);
        await flush(8);
        expect(calls).toHaveLength(1);
        expect(calls[0].fileName).toBe("电商订单系统.drawio");
        expect(await readBlob(calls[0].blob)).toBe(expected);
        expect(dialog(container)).toBeNull();
        expect(toastText(container)).toBe("已导出 电商订单系统.drawio（2 页）");
        expect(JSON.stringify(store.getState().file.model)).toBe(before);
    });

    it("reports a failed copy when the clipboard is unavailable", async () => {
        let failNext = true;
        const deps: SaveDeps = {
            isElectron: () => true,
            triggerDownload: () => {
                if (failNext) {
                    failNext = false;
                    throw new Error("save failed");
                }
            }
        };
        Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
        const { rendered } = await mountPanel({ model: createSampleModel(), saveDeps: deps });
        const { container } = rendered;
        await fireEvent.click(container.querySelector('[data-testid="export-button"]') as HTMLElement);
        await flush();
        await fireEvent.click(container.querySelector('[data-testid="export-run"]') as HTMLElement);
        await flush(8);
        expect(container.querySelector('[data-testid="export-error"]')).not.toBeNull();
        await fireEvent.click(container.querySelector('[data-testid="export-copy-xml"]') as HTMLElement);
        await flush(8);
        expect(toastText(container)).toBe("复制失败，请手动复制");
    });
});

describe("ModelPanel · export validation gate and issue locating (AC-04 / AC-09)", () => {
    beforeEach(() => {
        useZh();
        resetExportBus();
    });
    afterEach(() => resetExportBus());

    function twoContextsWithInvalidRelation(): Model {
        const model = createEmptyModel("关系错误");
        model.contexts = [
            { id: "a", name: "订单", type: "CORE" },
            { id: "b", name: "库存", type: "SUPPORTING" }
        ];
        model.relationships = [{ id: "r-bad", fromContextId: "a", toContextId: "b", pattern: "CUSTOMER_SUPPLIER" }];
        return model;
    }

    it("blocks export on a hard error, toasts the reason and selects the offending relationship", async () => {
        const model = twoContextsWithInvalidRelation();
        const { rendered } = await mountPanel({ model, saveDeps: electronDownloadDeps().deps });
        const { container } = rendered;
        // make the relationship invalid: both ends on the same context
        await fireEvent.click(container.querySelector('[data-testid="view-map"]') as HTMLElement);
        await fireEvent.click(container.querySelector('[data-testid="tree-relationship"] .ddd-tmain') as HTMLElement);
        await flush();
        await fireEvent.change(container.querySelector('[data-testid="field-to"]') as HTMLElement, { target: { value: "a" } });
        await flush();

        await fireEvent.click(container.querySelector('[data-testid="export-button"]') as HTMLElement);
        await flush();
        expect(dialog(container)).toBeNull();
        expect(toastText(container)).toBe("无法导出：关系的两端不能是同一个上下文");
        expect(container.querySelector('[data-testid="form-relationship"] [data-testid="relation-same-error"]')).not.toBeNull();
        const row = container.querySelector('[data-testid="tree-relationship"]') as HTMLElement;
        expect(row.className).toContain("on");
    });

    it("switches to the domain view and the owning context to locate an invalid aggregate", async () => {
        const model = createSampleModel();
        // break an aggregate in ctx-payment (not the default first context)
        const payment = model.aggregates.find((aggregate) => aggregate.id === "agg-payment")!;
        payment.name = "   ";
        const { rendered } = await mountPanel({ model, saveDeps: electronDownloadDeps().deps });
        const { container } = rendered;
        expect((container.querySelector('[data-testid="export-button"]') as HTMLButtonElement).disabled).toBe(false);

        await fireEvent.click(container.querySelector('[data-testid="export-button"]') as HTMLElement);
        await flush(8);
        expect(dialog(container)).toBeNull();
        expect(toastText(container)).toBe("无法导出：聚合名称不能为空");
        expect(container.querySelector('[data-testid="model-panel"]')?.getAttribute("data-view")).toBe("domain");
        expect((container.querySelector('[data-testid="domain-context-select"]') as HTMLSelectElement).value).toBe("ctx-payment");
        expect(container.querySelector('[data-testid="form-aggregate"] [data-testid="name-error"]')?.textContent).toBe("名称不能为空");
        expect(container.querySelector('[data-testid="tree-aggregate"].on, [data-testid="tree-aggregate"] .ddd-tname')?.textContent).toContain("未命名聚合");
    });

    it("locates an invalid entity in the domain view", async () => {
        const model = createSampleModel();
        model.aggregates[0].entities[0].name = "";
        const { rendered } = await mountPanel({ model, saveDeps: electronDownloadDeps().deps });
        const { container } = rendered;
        await fireEvent.click(container.querySelector('[data-testid="export-button"]') as HTMLElement);
        await flush(8);
        expect(container.querySelector('[data-testid="model-panel"]')?.getAttribute("data-view")).toBe("domain");
        expect(container.querySelector('[data-testid="form-entity"] [data-testid="name-error"]')?.textContent).toBe("名称不能为空");
    });

    it("blocks and explains on a model-level error (empty model name) without opening the dialog", async () => {
        const model = createSampleModel();
        model.name = "  ";
        const { rendered } = await mountPanel({ model, saveDeps: electronDownloadDeps().deps });
        const { container } = rendered;
        await fireEvent.click(container.querySelector('[data-testid="export-button"]') as HTMLElement);
        await flush();
        expect(dialog(container)).toBeNull();
        expect(toastText(container)).toBe("无法导出：模型名称不能为空");
    });

    it("disables the export button with a tooltip when there is no context", async () => {
        const { rendered } = await mountPanel();
        const { container } = rendered;
        const button = container.querySelector('[data-testid="export-button"]') as HTMLButtonElement;
        expect(button.disabled).toBe(true);
        expect(button.getAttribute("title")).toBe("先添加至少 1 个限界上下文");
    });
});

describe("ModelPanel · export command wiring (exportBus) and English dialog", () => {
    beforeEach(() => {
        useZh();
        resetExportBus();
    });
    afterEach(() => {
        resetExportBus();
        useZh();
    });

    it("opens the export dialog when the export command fires on a mounted panel", async () => {
        const { rendered } = await mountPanel({ model: createSampleModel() });
        const { container } = rendered;
        expect(dialog(container)).toBeNull();
        requestExport();
        await flush(6);
        expect(dialog(container)).not.toBeNull();
        expect(container.querySelector('[data-testid="export-filename"]')?.textContent).toBe("电商订单系统.drawio");
    });

    it("consumes a pending command request when the panel mounts later", async () => {
        requestExport();
        const { rendered } = await mountPanel({ model: createSampleModel() });
        await flush(6);
        expect(dialog(rendered.container)).not.toBeNull();
    });

    it("does nothing but explain when the command fires on an empty model", async () => {
        const { rendered } = await mountPanel();
        const { container } = rendered;
        requestExport();
        await flush(6);
        expect(dialog(container)).toBeNull();
        expect(toastText(container)).toBe("先添加至少 1 个限界上下文");
    });

    it("renders the export dialog, failure and success toast in English", async () => {
        useEn();
        let failNext = true;
        const calls: DownloadCall[] = [];
        const deps: SaveDeps = {
            isElectron: () => true,
            triggerDownload: (fileName: string, blob: Blob) => {
                if (failNext) {
                    failNext = false;
                    throw new Error("disk full");
                }
                calls.push({ fileName, blob });
            }
        };
        const { rendered } = await mountPanel({ model: createSampleModel(), lang: "en_US", saveDeps: deps, now: () => FIXED_NOW });
        const { container } = rendered;
        await fireEvent.click(container.querySelector('[data-testid="export-button"]') as HTMLElement);
        await flush();
        const dlg = dialog(container) as HTMLElement;
        expect(dlg.textContent).toContain("Export .drawio");
        expect(dlg.textContent).toContain("Pages to export · 2 in total");
        expect(dlg.querySelector('[data-testid="export-page-context-map"]')?.textContent).toContain("Context Map");
        expect(dlg.querySelector('[data-testid="export-page-context-map"]')?.textContent).toContain("4 contexts · 4 relationships");
        expect(dlg.querySelector('[data-testid="export-page-domain-model"]')?.textContent).toContain("Domain Model");
        expect(dlg.querySelector('[data-testid="export-page-domain-model"]')?.textContent).toContain(
            "4 contexts · 5 aggregates · 2 domain services · 1 references"
        );
        expect(dlg.textContent).toContain("Include legend");
        expect(dlg.textContent).toContain("System “Save As” dialog");
        expect(dlg.querySelector('[data-testid="export-run"]')?.textContent).toBe("Export");
        expect(dlg.querySelector('[data-testid="export-cancel"]')?.textContent).toBe("Cancel");

        await fireEvent.click(dlg.querySelector('[data-testid="export-run"]') as HTMLElement);
        await flush(8);
        expect(dlg.querySelector('[data-testid="export-error"]')?.textContent).toContain("Export failed:");
        expect(dlg.querySelector('[data-testid="export-retry"]')?.textContent).toBe("Retry");
        expect(dlg.querySelector('[data-testid="export-copy-xml"]')?.textContent).toBe("Copy XML");

        await fireEvent.click(dlg.querySelector('[data-testid="export-retry"]') as HTMLElement);
        await flush(8);
        expect(calls).toHaveLength(1);
        expect(toastText(container)).toBe("Exported 电商订单系统.drawio (2 pages)");

        // one-page English toast uses the singular
        useEn();
        const single = await mountPanel({ model: contextsOnlyModel(), lang: "en_US", saveDeps: electronDownloadDeps().deps, now: () => FIXED_NOW });
        await fireEvent.click(single.rendered.container.querySelector('[data-testid="export-button"]') as HTMLElement);
        await flush();
        expect(single.rendered.container.querySelector(".ddd-export-summary-title")?.textContent?.trim()).toBe(
            "Pages to export · 1 in total"
        );
        expect(single.rendered.container.querySelector('[data-testid="export-domain-empty-note"]')?.textContent?.trim()).toBe(
            "No domain model content yet — only 1 page will be exported"
        );
        await fireEvent.click(single.rendered.container.querySelector('[data-testid="export-run"]') as HTMLElement);
        await flush(8);
        expect(toastText(single.rendered.container)).toBe("Exported 只有上下文.drawio (1 page)");
    });
});
