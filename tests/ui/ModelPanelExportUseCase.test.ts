import { readFileSync } from "node:fs";
import { fireEvent, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSampleProjectModel, createUseCaseSample } from "@/model/uml/sample";
import { createEmptyModel, type Model } from "@/model/uml/types";
import { resetExportBus } from "@/stores/exportBus";
import type { SaveDeps } from "@/ui/saveFile";
import { byTestId, mountPanel, queryByTestId } from "./helpers";

const EXPORT_NOW = new Date("2026-12-20T09:00:00.000Z");
const GOLDEN_TWO_PAGE = readFileSync("tests/golden/two-page-sample.drawio", "utf8");
const GOLDEN_USE_CASE = readFileSync("tests/golden/use-case-sample.drawio", "utf8");

interface DownloadRecord {
    fileName: string;
    blob: Blob;
}

function electronSaveDeps(records: DownloadRecord[]): SaveDeps {
    return {
        isElectron: () => true,
        triggerDownload: (fileName, blob) => {
            records.push({ fileName, blob });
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
    await fireEvent.click(container.querySelector("#uml-btn-export") as HTMLButtonElement);
}

function useCaseOnlyModel(): Model {
    const model = createEmptyModel("电商订单系统");
    model.useCase = createUseCaseSample();
    return model;
}

beforeEach(() => {
    resetExportBus();
});

afterEach(() => {
    // nothing global to reset; kept for symmetry with ModelPanelExport.test.ts
});

describe("Export dialog — multi-page project export (0.7.0 §20.8)", () => {
    it("lists both pages (class first, use case second) with counts, multi-page size and multi-page hint", async () => {
        const { container } = await mountPanel({ model: createSampleProjectModel(), now: () => EXPORT_NOW });
        await openExport(container);
        const dialog = byTestId(container, "export-dialog");
        expect(dialog.querySelector("h4")?.textContent).toBe("导出 .drawio");
        expect(dialog.textContent).toContain("将导出以下页面");
        const rows = Array.from(dialog.querySelectorAll('[data-testid="export-page-row"]'));
        expect(rows).toHaveLength(2);
        expect(rows.map((row) => row.getAttribute("data-page-kind"))).toEqual(["class", "useCase"]);
        expect(rows[0].querySelector("b")?.textContent).toBe("类图");
        expect(rows[1].querySelector("b")?.textContent).toBe("用例图");
        expect(byTestId(container, "export-counts").textContent?.trim()).toBe(
            "3 个限界上下文 · 5 个类 · 1 个接口 · 12 条属性 · 9 条方法 · 5 条关系"
        );
        expect(byTestId(container, "export-counts-useCase").textContent?.trim()).toBe(
            "4 个参与者 · 8 个用例 · 1 个系统边界 · 10 条关系"
        );
        expect(byTestId(container, "export-file-name").textContent).toBe("电商订单系统.drawio");
        expect(byTestId(container, "export-page-size").textContent).toBe("类图 1029 × 394；用例图 521 × 414");
        expect(dialog.querySelector(".uml-export-hint")?.textContent).toContain("2 页：类图 + 用例图");
        expect(dialog.querySelector(".uml-export-hint")?.textContent).toContain("用例图 = 系统边界 + 参与者 + 用例椭圆 + 四种关系线型");
    });

    it("saves the two-page mxfile matching the frozen golden and toasts the page list", async () => {
        const records: DownloadRecord[] = [];
        const { container } = await mountPanel({
            model: createSampleProjectModel(),
            now: () => EXPORT_NOW,
            saveDeps: electronSaveDeps(records)
        });
        await openExport(container);
        await fireEvent.click(byTestId(container, "export-confirm"));
        await waitFor(() => expect(records).toHaveLength(1));
        expect(records[0].fileName).toBe("电商订单系统.drawio");
        expect(await blobText(records[0].blob)).toBe(GOLDEN_TWO_PAGE);
        await waitFor(() => expect(queryByTestId(container, "export-dialog")).toBeNull());
        expect(byTestId(container, "toast").textContent).toBe("已导出 电商订单系统.drawio（2 页 · 类图 + 用例图）");
    });

    it("exports a use-case-only project as a single use-case page (no empty class page)", async () => {
        const records: DownloadRecord[] = [];
        const { container } = await mountPanel({
            model: useCaseOnlyModel(),
            now: () => EXPORT_NOW,
            saveDeps: electronSaveDeps(records)
        });
        await openExport(container);
        const dialog = byTestId(container, "export-dialog");
        expect(dialog.querySelector("h4")?.textContent).toBe("导出 .drawio");
        // single page → the singular summary title and the single-page size format
        expect(dialog.textContent).toContain("将导出以下页面");
        expect(dialog.querySelectorAll('[data-testid="export-page-row"]')).toHaveLength(1);
        expect(byTestId(container, "export-counts").textContent?.trim()).toBe("4 个参与者 · 8 个用例 · 1 个系统边界 · 10 条关系");
        expect(byTestId(container, "export-page-size").textContent).toBe("521 × 414");
        const hint = dialog.querySelector(".uml-export-hint")?.textContent ?? "";
        expect(hint).toContain("1 页：用例图");
        expect(hint).toContain("自动布局：用例图 = 系统边界 + 参与者 + 用例椭圆 + 四种关系线型");
        await fireEvent.click(byTestId(container, "export-confirm"));
        await waitFor(() => expect(records).toHaveLength(1));
        expect(await blobText(records[0].blob)).toBe(GOLDEN_USE_CASE);
        expect(byTestId(container, "toast").textContent).toBe("已导出 电商订单系统.drawio（1 页 · 用例图）");
    });

    it("uses English page names, counts, size separator and plural pages title when the UI is English", async () => {
        const records: DownloadRecord[] = [];
        const { container } = await mountPanel({
            model: createSampleProjectModel(),
            lang: "en_US",
            now: () => EXPORT_NOW,
            saveDeps: electronSaveDeps(records)
        });
        await openExport(container);
        const dialog = byTestId(container, "export-dialog");
        expect(dialog.textContent).toContain("The following pages will be exported");
        const rows = Array.from(dialog.querySelectorAll('[data-testid="export-page-row"]'));
        expect(rows.map((row) => row.querySelector("b")?.textContent)).toEqual(["Class Diagram", "Use Case Diagram"]);
        expect(byTestId(container, "export-counts-useCase").textContent?.trim()).toBe(
            "4 actors · 8 use cases · 1 system boundaries · 10 relations"
        );
        expect(byTestId(container, "export-page-size").textContent).toBe("Class Diagram 1029 × 394; Use Case Diagram 521 × 414");
        expect(dialog.querySelector(".uml-export-hint")?.textContent).toContain("2 pages: Class Diagram + Use Case Diagram");
        await fireEvent.click(byTestId(container, "export-confirm"));
        await waitFor(() => expect(records).toHaveLength(1));
        expect(byTestId(container, "toast").textContent).toBe("Exported 电商订单系统.drawio (2 pages · Class Diagram + Use Case Diagram)");
    });
});
