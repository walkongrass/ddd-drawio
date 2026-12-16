import { afterEach, describe, expect, it, vi } from "vitest";
import {
    copyTextToClipboard,
    isElectron,
    saveBlobFile,
    triggerDownload,
    type WindowWithSavePicker
} from "@/ui/saveFile";

const originalUserAgent = navigator.userAgent;
const originalCreate = URL.createObjectURL;
const originalRevoke = URL.revokeObjectURL;

function setUserAgent(value: string): void {
    Object.defineProperty(navigator, "userAgent", { value, configurable: true });
}

afterEach(() => {
    setUserAgent(originalUserAgent);
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe("isElectron", () => {
    it("detects the Electron user agent used by SiYuan desktop", () => {
        setUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/152.0.0.0 Electron/44.11.5 Safari/537.36");
        expect(isElectron()).toBe(true);
    });

    it("is false for a regular desktop browser", () => {
        setUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/152.0.0.0 Safari/537.36");
        expect(isElectron()).toBe(false);
    });
});

describe("triggerDownload", () => {
    it("clicks a hidden anchor with the file name prefilled and revokes the blob URL afterwards", () => {
        vi.useFakeTimers();
        const createObjectURL = vi.fn(() => "blob:mock-url");
        const revokeObjectURL = vi.fn();
        URL.createObjectURL = createObjectURL as unknown as typeof URL.createObjectURL;
        URL.revokeObjectURL = revokeObjectURL as unknown as typeof URL.revokeObjectURL;

        let captured: HTMLAnchorElement | null = null;
        const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
            captured = this;
        });
        const blob = new Blob(["<mxfile/>"], { type: "application/xml;charset=utf-8" });

        triggerDownload("电商订单系统.drawio", blob);

        expect(createObjectURL).toHaveBeenCalledWith(blob);
        expect(clickSpy).toHaveBeenCalledTimes(1);
        expect(captured).not.toBeNull();
        expect(captured!.download).toBe("电商订单系统.drawio");
        expect(captured!.href).toBe("blob:mock-url");
        expect(captured!.style.display).toBe("none");
        // the anchor is removed from the document again
        expect(document.body.contains(captured!)).toBe(false);
        // the blob URL is revoked on the next tick, not before the click was consumed
        expect(revokeObjectURL).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(revokeObjectURL).toHaveBeenCalledWith("blob:mock-url");
    });
});

describe("saveBlobFile", () => {
    const blob = new Blob(["<mxfile/>"], { type: "application/xml;charset=utf-8" });
    const options = { mimeType: "application/xml;charset=utf-8", extension: ".drawio", description: "Draw.io" };

    it("uses the anchor download directly in Electron (native Save As dialog), even if a picker exists", async () => {
        const picker = vi.fn();
        const download = vi.fn();
        const result = await saveBlobFile("model.drawio", blob, options, {
            isElectron: () => true,
            picker: picker as unknown as WindowWithSavePicker["showSaveFilePicker"],
            triggerDownload: download
        });
        expect(result).toBe("saved");
        expect(picker).not.toHaveBeenCalled();
        expect(download).toHaveBeenCalledWith("model.drawio", blob);
    });

    it("uses showSaveFilePicker outside Electron and writes the blob through the writable stream", async () => {
        const write = vi.fn(async () => undefined);
        const close = vi.fn(async () => undefined);
        const createWritable = vi.fn(async () => ({ write, close }));
        const picker = vi.fn(async () => ({ createWritable }));
        const download = vi.fn();

        const result = await saveBlobFile("电商订单系统.drawio", blob, options, {
            isElectron: () => false,
            picker: picker as unknown as WindowWithSavePicker["showSaveFilePicker"],
            triggerDownload: download
        });

        expect(result).toBe("saved");
        expect(picker).toHaveBeenCalledWith({
            suggestedName: "电商订单系统.drawio",
            types: [{ description: "Draw.io", accept: { "application/xml": [".drawio"] } }]
        });
        expect(createWritable).toHaveBeenCalledTimes(1);
        expect(write).toHaveBeenCalledWith(blob);
        expect(close).toHaveBeenCalledTimes(1);
        expect(download).not.toHaveBeenCalled();
    });

    it("reports 'cancelled' when the picker is dismissed and does not fall back to a download", async () => {
        const picker = vi.fn(async () => {
            const error = new Error("The user aborted a request.");
            error.name = "AbortError";
            throw error;
        });
        const download = vi.fn();

        const result = await saveBlobFile("model.drawio", blob, options, {
            isElectron: () => false,
            picker: picker as unknown as WindowWithSavePicker["showSaveFilePicker"],
            triggerDownload: download
        });

        expect(result).toBe("cancelled");
        expect(download).not.toHaveBeenCalled();
    });

    it("falls back to the anchor download when the picker fails for another reason or is unavailable", async () => {
        const picker = vi.fn(async () => {
            throw new Error("permission denied");
        });
        const download = vi.fn();
        const failed = await saveBlobFile("model.drawio", blob, options, {
            isElectron: () => false,
            picker: picker as unknown as WindowWithSavePicker["showSaveFilePicker"],
            triggerDownload: download
        });
        expect(failed).toBe("saved");
        expect(download).toHaveBeenCalledWith("model.drawio", blob);

        const download2 = vi.fn();
        const unavailable = await saveBlobFile("model.drawio", blob, options, {
            isElectron: () => false,
            picker: null,
            triggerDownload: download2
        });
        expect(unavailable).toBe("saved");
        expect(download2).toHaveBeenCalledWith("model.drawio", blob);
    });

    it("reads the picker from window when deps.picker is undefined (non-Electron browser)", async () => {
        const write = vi.fn(async () => undefined);
        const close = vi.fn(async () => undefined);
        const createWritable = vi.fn(async () => ({ write, close }));
        const picker = vi.fn(async () => ({ createWritable }));
        const windowWithPicker = window as WindowWithSavePicker;
        const previous = windowWithPicker.showSaveFilePicker;
        windowWithPicker.showSaveFilePicker = picker as unknown as WindowWithSavePicker["showSaveFilePicker"];
        try {
            const result = await saveBlobFile("model.drawio", blob, options, {
                isElectron: () => false,
                triggerDownload: vi.fn()
            });
            expect(result).toBe("saved");
            expect(picker).toHaveBeenCalledTimes(1);
        } finally {
            windowWithPicker.showSaveFilePicker = previous;
        }
    });
});

describe("copyTextToClipboard", () => {
    it("prefers the async Clipboard API", async () => {
        const writeText = vi.fn(async () => undefined);
        const execCopy = vi.fn(() => false);
        const ok = await copyTextToClipboard("<mxfile/>", { clipboard: { writeText }, execCopy });
        expect(ok).toBe(true);
        expect(writeText).toHaveBeenCalledWith("<mxfile/>");
        expect(execCopy).not.toHaveBeenCalled();
    });

    it("falls back to execCommand('copy') when the Clipboard API rejects or is missing", async () => {
        const writeText = vi.fn(async () => {
            throw new Error("denied");
        });
        const execCopy = vi.fn(() => true);
        expect(await copyTextToClipboard("xml", { clipboard: { writeText }, execCopy })).toBe(true);
        expect(execCopy).toHaveBeenCalledWith("xml");

        const execCopy2 = vi.fn(() => true);
        expect(await copyTextToClipboard("xml2", { clipboard: null, execCopy: execCopy2 })).toBe(true);
        expect(execCopy2).toHaveBeenCalledWith("xml2");
    });

    it("returns false when neither path works", async () => {
        expect(await copyTextToClipboard("xml", { clipboard: null, execCopy: () => false })).toBe(false);
        expect(
            await copyTextToClipboard("xml", {
                clipboard: null,
                execCopy: () => {
                    throw new Error("blocked");
                }
            })
        ).toBe(false);
    });
});
