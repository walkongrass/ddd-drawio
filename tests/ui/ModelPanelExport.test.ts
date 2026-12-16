import { readFileSync } from "node:fs";
import { fireEvent, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSampleModel } from "@/model/uml/sample";
import { createEmptyModel } from "@/model/uml/types";
import { requestExport, resetExportBus } from "@/stores/exportBus";
import type { SaveDeps } from "@/ui/saveFile";
import { cls, model as makeModel, pkg, rel } from "../model/uml/fixtures";
import { byTestId, mountPanel, queryByTestId, wait } from "./helpers";

const sample = createSampleModel;
const GOLDEN_ZH = readFileSync("tests/golden/sample-zh.drawio", "utf8");
const GOLDEN_EN = readFileSync("tests/golden/sample-en.drawio", "utf8");

interface DownloadRecord {
    fileName: string;
    blob: Blob;
}

function electronSaveDeps(records: DownloadRecord[], shouldFail: () => boolean = () => false): SaveDeps {
    return {
        isElectron: () => true,
        triggerDownload: (fileName, blob) => {
            records.push({ fileName, blob });
            if (shouldFail()) {
                throw new Error("写入失败");
            }
        }
    };
}

async function blobText(blob: Blob): Promise<string> {
    const candidate = blob as Blob & { text?: () => Promise<string> };
    if (typeof candidate.text === "function") {
        return await candidate.text();
    }
    return await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(blob);
    });
}

async function openExport(container: HTMLElement): Promise<void> {
    const button = container.querySelector("#uml-btn-export") as HTMLButtonElement;
    await fireEvent.click(button);
}

beforeEach(() => {
    resetExportBus();
});

afterEach(() => {
    delete (window.navigator as unknown as { clipboard?: unknown }).clipboard;
});

describe("Export dialog (AC-20)", () => {
    it("opens with the single-page summary, file name, page size, save method and hint", async () => {
        const { container } = await mountPanel({ model: sample() });
        const exportButton = container.querySelector("#uml-btn-export") as HTMLButtonElement;
        expect(exportButton.disabled).toBe(false);
        await openExport(container);
        const dialog = byTestId(container, "export-dialog");
        expect(dialog.querySelector("h4")?.textContent).toBe("导出 .drawio");
        expect(dialog.textContent).toContain("将导出以下页面");
        expect(dialog.querySelector(".uml-export-rowtext b")?.textContent).toBe("类图");
        expect(byTestId(container, "export-counts").textContent?.trim()).toBe("3 个包 · 5 个类 · 1 个接口 · 12 条属性 · 9 条方法 · 5 条关系");
        expect(byTestId(container, "export-file-name").textContent).toBe("电商订单系统.drawio");
        expect(byTestId(container, "export-page-size").textContent).toBe("1029 × 394");
        expect(dialog.textContent).toContain("系统『另存为』对话框");
        expect(dialog.textContent).toContain("diagrams.net / draw.io 桌面 / VS Code Draw.io");
        expect(dialog.textContent).toContain("每次导出都按当前模型全量重新生成");
        expect(dialog.textContent).toContain("单向导出");
        expect(byTestId(container, "export-cancel").textContent).toBe("取消");
        expect(byTestId(container, "export-copy").textContent).toBe("复制 XML");
        expect(byTestId(container, "export-confirm").textContent?.trim()).toBe("导出");
        // Dialog takes focus; preview drag is disabled while it is open.
        expect(document.activeElement).toBe(dialog);
    });

    it("closes on cancel, ✕, Esc and mask click without producing a file", async () => {
        const records: DownloadRecord[] = [];
        const { container, store } = await mountPanel({ model: sample(), saveDeps: electronSaveDeps(records) });
        const before = JSON.stringify(store.getState().file.model);

        await openExport(container);
        await fireEvent.click(byTestId(container, "export-cancel"));
        expect(queryByTestId(container, "export-dialog")).toBeNull();

        await openExport(container);
        await fireEvent.click(byTestId(container, "export-close"));
        expect(queryByTestId(container, "export-dialog")).toBeNull();

        await openExport(container);
        await fireEvent.keyDown(window, { key: "Escape" });
        expect(queryByTestId(container, "export-dialog")).toBeNull();

        await openExport(container);
        await fireEvent.click(byTestId(container, "uml-overlay"));
        expect(queryByTestId(container, "export-dialog")).toBeNull();

        expect(records).toHaveLength(0);
        expect(JSON.stringify(store.getState().file.model)).toBe(before);
    });

    it("updates the summary counts live after model edits", async () => {
        const { container } = await mountPanel({ model: sample() });
        await fireEvent.click(container.querySelector('[data-sel="package:pkg-pay"]') as HTMLElement);
        await fireEvent.click(container.querySelector('[data-act="add-subpkg"]') as HTMLElement);
        await openExport(container);
        expect(byTestId(container, "export-counts").textContent?.trim()).toBe("4 个包 · 5 个类 · 1 个接口 · 12 条属性 · 9 条方法 · 5 条关系");
        expect(byTestId(container, "export-page-size").textContent).not.toBe("1029 × 394");
    });

    it("uses singular English nouns for counts of one in the tree and the export dialog", async () => {
        const singular = makeModel({
            name: "Singleton",
            packages: [pkg("p1", "Only")],
            classifiers: [
                cls("c1", "OnlyClass", "class", "p1", {
                    attributes: [{ id: "a1", text: "- id: UUID" }],
                    methods: [{ id: "m1", text: "+ run(): void" }]
                }),
                cls("i1", "OnlyInterface", "interface", "p1")
            ],
            relations: [rel("e1", "REALIZATION", "c1", "i1")]
        });
        const { container } = await mountPanel({ model: singular, lang: "en_US" });
        expect(byTestId(container, "tree-counts").textContent).toBe(
            "1 package · 1 class · 1 interface"
        );
        await openExport(container);
        expect(byTestId(container, "export-counts").textContent?.trim()).toBe(
            "1 package · 1 class · 1 interface · 1 attribute · 1 method · 1 relation"
        );
    });
});

describe("Export save flow (AC-20, AC-24, AC-25)", () => {
    it("saves via the system Save As channel: blob equals the frozen golden file, dialog closes, success toast", async () => {
        const records: DownloadRecord[] = [];
        const { container } = await mountPanel({ model: sample(), saveDeps: electronSaveDeps(records) });
        await openExport(container);
        await fireEvent.click(byTestId(container, "export-confirm"));
        await waitFor(() => expect(records).toHaveLength(1));
        expect(records[0].fileName).toBe("电商订单系统.drawio");
        expect(await blobText(records[0].blob)).toBe(GOLDEN_ZH);
        await waitFor(() => expect(queryByTestId(container, "export-dialog")).toBeNull());
        expect(byTestId(container, "toast").textContent).toBe("已导出 电商订单系统.drawio（1 页 · 类图）");
    });

    it("exports the English page name when the UI is English (matches golden sample-en)", async () => {
        const records: DownloadRecord[] = [];
        const { container } = await mountPanel({ model: sample(), lang: "en_US", saveDeps: electronSaveDeps(records) });
        await openExport(container);
        const dialog = byTestId(container, "export-dialog");
        expect(dialog.querySelector("h4")?.textContent).toBe("Export .drawio");
        expect(dialog.textContent).toContain("The following page will be exported");
        expect(byTestId(container, "export-counts").textContent?.trim()).toBe("3 packages · 5 classes · 1 interface · 12 attributes · 9 methods · 5 relations");
        expect(dialog.textContent).toContain("System “Save As” dialog");
        await fireEvent.click(byTestId(container, "export-confirm"));
        await waitFor(() => expect(records).toHaveLength(1));
        expect(await blobText(records[0].blob)).toBe(GOLDEN_EN);
        expect(byTestId(container, "toast").textContent).toBe("Exported 电商订单系统.drawio (1 page · Class Diagram)");
    });

    it("treats a cancelled browser picker as not exported: no error, no fallback download, dialog stays open", async () => {
        const triggerDownload = vi.fn();
        const picker = vi.fn(async (_options?: unknown) => {
            const error = new Error("The user aborted a request.");
            error.name = "AbortError";
            throw error;
        });
        const { container, store } = await mountPanel({
            model: sample(),
            saveDeps: { isElectron: () => false, picker: picker as never, triggerDownload }
        });
        const before = JSON.stringify(store.getState().file.model);
        await openExport(container);
        await fireEvent.click(byTestId(container, "export-confirm"));
        await waitFor(() => expect(picker).toHaveBeenCalledTimes(1));
        expect(picker.mock.calls[0][0]).toMatchObject({ suggestedName: "电商订单系统.drawio" });
        expect(triggerDownload).not.toHaveBeenCalled();
        expect(queryByTestId(container, "export-error")).toBeNull();
        expect(queryByTestId(container, "export-dialog")).not.toBeNull();
        expect(JSON.stringify(store.getState().file.model)).toBe(before);
        // Can export again after cancelling.
        await fireEvent.click(byTestId(container, "export-confirm"));
        await waitFor(() => expect(picker).toHaveBeenCalledTimes(2));
    });

    it("keeps the dialog on failure with the error, retry and copy XML; retry reuses the same XML", async () => {
        const records: DownloadRecord[] = [];
        let fail = true;
        const { container } = await mountPanel({
            model: sample(),
            saveDeps: electronSaveDeps(records, () => fail)
        });
        await openExport(container);
        await fireEvent.click(byTestId(container, "export-confirm"));
        await waitFor(() => expect(queryByTestId(container, "export-error")).not.toBeNull());
        expect(byTestId(container, "export-error").textContent).toBe("导出失败：写入失败");
        expect(queryByTestId(container, "export-dialog")).not.toBeNull();
        expect(byTestId(container, "export-confirm").textContent?.trim()).toBe("重试");
        expect(byTestId(container, "export-copy")).toBeTruthy();
        expect(records).toHaveLength(1);
        const firstText = await blobText(records[0].blob);

        // Retry after the failure clears: same XML content as the first attempt.
        fail = false;
        await fireEvent.click(byTestId(container, "export-confirm"));
        await waitFor(() => expect(queryByTestId(container, "export-dialog")).toBeNull());
        expect(records).toHaveLength(2);
        expect(await blobText(records[1].blob)).toBe(firstText);
        expect(firstText).toBe(GOLDEN_ZH);
        expect(byTestId(container, "toast").textContent).toContain("已导出 电商订单系统.drawio");
    });

    it("ignores Esc while a save is in progress (busy guard), then closes normally", async () => {
        const write = vi.fn(async (_data: Blob) => undefined);
        let resolvePicker!: (handle: unknown) => void;
        const picker = vi.fn(
            (_options?: unknown) =>
                new Promise((resolve) => {
                    resolvePicker = resolve;
                })
        );
        const { container } = await mountPanel({
            model: sample(),
            saveDeps: { isElectron: () => false, picker: picker as never, triggerDownload: vi.fn() }
        });
        await openExport(container);
        await fireEvent.click(byTestId(container, "export-confirm"));
        await waitFor(() => expect(picker).toHaveBeenCalledTimes(1));

        await fireEvent.keyDown(window, { key: "Escape" });
        expect(queryByTestId(container, "export-dialog")).not.toBeNull();

        resolvePicker({
            createWritable: async () => ({ write, close: async () => undefined })
        });
        await waitFor(() => expect(queryByTestId(container, "export-dialog")).toBeNull());
        expect(write).toHaveBeenCalledTimes(1);
        expect(await blobText(write.mock.calls[0][0])).toBe(GOLDEN_ZH);
        expect(byTestId(container, "toast").textContent).toBe("已导出 电商订单系统.drawio（1 页 · 类图）");
    });

    it("copies the full XML to the clipboard and reports success / failure", async () => {
        const writeText = vi.fn(async (_text: string) => undefined);
        Object.defineProperty(window.navigator, "clipboard", { value: { writeText }, configurable: true });
        const { container } = await mountPanel({ model: sample() });
        await openExport(container);
        await fireEvent.click(byTestId(container, "export-copy"));
        await waitFor(() => expect(byTestId(container, "toast").textContent).toBe("已复制 XML，可粘贴保存为 .drawio"));
        expect(writeText).toHaveBeenCalledTimes(1);
        expect(writeText.mock.calls[0][0]).toBe(GOLDEN_ZH);
        // Dialog remains open after copying.
        expect(queryByTestId(container, "export-dialog")).not.toBeNull();

        // Clipboard unavailable (no execCommand fallback in jsdom) → failure toast.
        Object.defineProperty(window.navigator, "clipboard", {
            value: { writeText: vi.fn(async () => Promise.reject(new Error("denied"))) },
            configurable: true
        });
        await fireEvent.click(byTestId(container, "export-copy"));
        await waitFor(() => expect(byTestId(container, "toast").textContent).toBe("复制失败，请手动复制"));
    });
});

describe("Export gate (AC-04, AC-12, AC-25)", () => {
    it("blocks an empty or unnamed model and never opens the dialog", async () => {
        const unnamed = await mountPanel({ model: createEmptyModel("") });
        await openExport(unnamed.container);
        expect(queryByTestId(unnamed.container, "export-dialog")).toBeNull();
        expect(byTestId(unnamed.container, "toast").textContent).toBe("无法导出：模型名称不能为空");

        const named = await mountPanel({ model: createEmptyModel("空模型") });
        await openExport(named.container);
        expect(queryByTestId(named.container, "export-dialog")).toBeNull();
        expect(byTestId(named.container, "toast").textContent).toBe("无法导出：模型为空：至少添加 1 个类、接口或包");
    });

    it("blocks unnamed packages / classes / interfaces, shows the reason and locates the object", async () => {
        const pkgModel = makeModel({ packages: [pkg("p1", "   "), pkg("p2", "订单")] });
        const p1 = await mountPanel({ model: pkgModel });
        await openExport(p1.container);
        expect(queryByTestId(p1.container, "export-dialog")).toBeNull();
        expect(byTestId(p1.container, "toast").textContent).toBe("无法导出：包名称不能为空");
        expect(byTestId(p1.container, "form-title").textContent).toBe("未命名包");
        expect(p1.container.querySelector(".uml-tree .uml-t-row.on")?.getAttribute("data-sel")).toBe("package:p1");

        const classModel = makeModel({ classifiers: [cls("c1", " "), cls("c2", "正常")] });
        const c1 = await mountPanel({ model: classModel });
        await openExport(c1.container);
        expect(byTestId(c1.container, "toast").textContent).toBe("无法导出：类名称不能为空");
        expect(byTestId(c1.container, "form-title").textContent).toBe("未命名类");
        expect(c1.container.querySelector(".uml-tree .uml-t-row.on")?.getAttribute("data-sel")).toBe("classifier:c1");

        const ifaceModel = makeModel({ classifiers: [cls("i1", "", "interface")] });
        const i1 = await mountPanel({ model: ifaceModel });
        await openExport(i1.container);
        expect(byTestId(i1.container, "toast").textContent).toBe("无法导出：接口名称不能为空");
        expect(i1.container.querySelector(".uml-tree .uml-t-row.on")?.getAttribute("data-sel")).toBe("classifier:i1");
    });

    it("blocks an invalid relation and locates it in the relation form", async () => {
        const bad = makeModel({
            classifiers: [cls("a", "A"), cls("b", "B"), cls("i", "I", "interface")],
            relations: [
                rel("ok", "ASSOCIATION", "a", "b"),
                rel("bad", "INHERITANCE", "a", "i")
            ]
        });
        const { container } = await mountPanel({ model: bad });
        await openExport(container);
        expect(queryByTestId(container, "export-dialog")).toBeNull();
        expect(byTestId(container, "toast").textContent).toBe("无法导出：「继承」只能从类指向类");
        expect(byTestId(container, "form-title").textContent).toBe("A ──▷ I");
    });

    it("reports the first issue in order when several exist", async () => {
        const bad = makeModel({
            name: "M",
            packages: [pkg("p1", "")],
            classifiers: [cls("c1", "")]
        });
        const { container } = await mountPanel({ model: bad });
        await openExport(container);
        expect(byTestId(container, "toast").textContent).toBe("无法导出：包名称不能为空");
        expect(byTestId(container, "form-title").textContent).toBe("未命名包");
    });

    it("localizes the gate toast in English", async () => {
        const { container } = await mountPanel({ model: makeModel({ classifiers: [cls("c1", "")] }), lang: "en_US" });
        await openExport(container);
        expect(byTestId(container, "toast").textContent).toBe("Cannot export: Class name cannot be empty");
        expect(queryByTestId(container, "export-dialog")).toBeNull();
    });
});

describe("Export command bus", () => {
    it("opens the dialog when the export command is requested (panel already mounted)", async () => {
        const { container } = await mountPanel({ model: sample() });
        requestExport();
        await waitFor(() => expect(queryByTestId(container, "export-dialog")).not.toBeNull());
        expect(byTestId(container, "export-file-name").textContent).toBe("电商订单系统.drawio");
    });

    it("gate applies to command-triggered exports too", async () => {
        const { container } = await mountPanel({ model: createEmptyModel("空模型") });
        requestExport();
        await waitFor(() => expect(byTestId(container, "toast").textContent).toBe("无法导出：模型为空：至少添加 1 个类、接口或包"));
        expect(queryByTestId(container, "export-dialog")).toBeNull();
    });

    it("switches back to the class diagram when the export command fires on a placeholder page", async () => {
        const { container } = await mountPanel({ model: sample() });
        await fireEvent.click(container.querySelector("#uml-tab-activity") as HTMLElement);
        expect(container.querySelector("#uml-future-view")).not.toBeNull();
        requestExport();
        await waitFor(() => expect(queryByTestId(container, "export-dialog")).not.toBeNull());
        expect(container.querySelector("#uml-future-view")).toBeNull();
        expect(container.querySelector("#uml-tab-class")?.getAttribute("aria-selected")).toBe("true");
    });
});

describe("Export dialog — preview interaction lock", () => {
    it("does not start a preview drag while the export dialog is open", async () => {
        const { container } = await mountPanel({ model: sample() });
        await openExport(container);
        expect(queryByTestId(container, "export-dialog")).not.toBeNull();
        const source = container.querySelector('.uml-diagram [data-node="n-card"]') as Element;
        await fireEvent.pointerDown(source, { button: 0, clientX: 10, clientY: 10 });
        await fireEvent.pointerMove(window, { clientX: 80, clientY: 80 });
        expect(queryByTestId(container, "link-ghost")).toBeNull();
        await fireEvent.pointerUp(window, { clientX: 80, clientY: 80 });
        await wait(0);
    });
});
