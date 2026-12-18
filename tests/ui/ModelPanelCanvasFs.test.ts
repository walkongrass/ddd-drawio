import { readFileSync } from "node:fs";
import { fireEvent, waitFor } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { computeClassLayout } from "@/model/drawio/classLayout";
import { createSampleModel } from "@/model/uml/sample";
import { byTestId, fakePlugin, mountPanel, queryByTestId } from "./helpers";

// ---- v1.6 §12 (0.4.0 F1): canvas fullscreen — AC-122–AC-130 ----

type FullscreenCapable = HTMLElement & {
    requestFullscreen?: () => Promise<void>;
    webkitRequestFullscreen?: () => Promise<void>;
};

function panelOf(container: HTMLElement): FullscreenCapable {
    return container.querySelector(".uml-model-panel") as FullscreenCapable;
}

function fsBtn(container: HTMLElement): HTMLButtonElement {
    return byTestId(container, "btn-canvas-fs") as HTMLButtonElement;
}

function sysBtn(container: HTMLElement): HTMLButtonElement | null {
    return queryByTestId(container, "btn-system-fs") as HTMLButtonElement | null;
}

function hintEl(container: HTMLElement): HTMLElement | null {
    return queryByTestId(container, "canvas-fs-hint");
}

function toastText(container: HTMLElement): string {
    return (byTestId(container, "toast").textContent ?? "").trim();
}

function isFs(container: HTMLElement): boolean {
    return panelOf(container).classList.contains("uml-canvas-fs");
}

async function enterFs(container: HTMLElement): Promise<void> {
    await fireEvent.click(fsBtn(container));
    await waitFor(() => expect(isFs(container)).toBe(true));
}

async function altShiftF(target: Element | Window = window, extra: Record<string, unknown> = {}): Promise<void> {
    await fireEvent.keyDown(target, { key: "F", code: "KeyF", altKey: true, shiftKey: true, ...extra });
}

/**
 * Simulates the SiYuan desktop host: its own window keydown listener is registered before the plugin's
 * and calls preventDefault() on every trusted Escape (walkthrough #67; main.8a3856442113ddc0cc30.js `ws`).
 * The plugin must still resolve Esc — `canvasDragging` (not `event.defaultPrevented`) owns drag priority.
 */
function installHostEscapeGuard(): { calls: KeyboardEvent[]; dispose: () => void } {
    const calls: KeyboardEvent[] = [];
    const guard = (event: KeyboardEvent): void => {
        if (event.key === "Escape") {
            calls.push(event);
            event.preventDefault();
        }
    };
    window.addEventListener("keydown", guard);
    return { calls, dispose: () => window.removeEventListener("keydown", guard) };
}

/** jsdom has no Fullscreen API: stub document.fullscreenElement + exitFullscreen per test. */
let fsEl: Element | null = null;

function stubFullscreenElement(): void {
    Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => fsEl });
}

afterEach(() => {
    fsEl = null;
    delete (document as unknown as { fullscreenElement?: unknown }).fullscreenElement;
    delete (document as unknown as { exitFullscreen?: unknown }).exitFullscreen;
    vi.restoreAllMocks();
});

describe("canvas fullscreen (v1.6 §12 / AC-122–AC-130)", () => {
    it("exposes the ⤢ 全屏 entry at the right end of the zoom toolbar and starts in the normal state (AC-122)", async () => {
        const { container } = await mountPanel({ model: createSampleModel() });
        const toolbar = container.querySelector('.uml-zoom-tools[role="toolbar"]');
        expect(toolbar?.getAttribute("aria-label")).toBe("画布缩放、布局、侧栏与全屏");
        const btn = fsBtn(container);
        expect(toolbar?.contains(btn)).toBe(true);
        expect(btn.textContent?.trim()).toBe("⤢ 全屏");
        expect(btn.getAttribute("aria-pressed")).toBe("false");
        expect(btn.getAttribute("aria-label")).toBe("全屏画布");
        expect(btn.getAttribute("title")).toContain("Alt+Shift+F");
        expect(btn.getAttribute("title")).toContain("Esc");
        expect(isFs(container)).toBe(false);
        expect(sysBtn(container)).toBeNull();
        expect(hintEl(container)).toBeNull();
    });

    it("enters on click: root class, exit button state, system button, hint and toast (AC-122, AC-130)", async () => {
        const { container } = await mountPanel({ model: createSampleModel() });
        const trigger = fsBtn(container);
        trigger.focus();
        await fireEvent.click(trigger);
        await waitFor(() => expect(isFs(container)).toBe(true));
        const panel = panelOf(container);
        expect(panel.classList.contains("is-canvas-fs")).toBe(true);
        const btn = fsBtn(container);
        expect(btn.textContent?.trim()).toBe("退出全屏");
        expect(btn.getAttribute("aria-pressed")).toBe("true");
        expect(btn.getAttribute("aria-label")).toBe("退出全屏");
        // Same button element keeps focus after toggling (AC-130).
        expect(document.activeElement).toBe(btn);
        expect(btn.getAttribute("title")).toContain("Esc");
        expect(btn.getAttribute("title")).toContain("Alt+Shift+F");
        const sys = sysBtn(container);
        expect(sys?.textContent?.trim()).toBe("⛶ 系统全屏");
        expect(sys?.getAttribute("aria-pressed")).toBe("false");
        expect(hintEl(container)?.textContent?.trim()).toBe("画布全屏 · 属性表单已收起 · Esc 退出");
        expect(byTestId(container, "toast").getAttribute("role")).toBe("status");
        expect(toastText(container)).toBe("已进入画布全屏（Esc 或「退出全屏」退出）");
        // Hid regions stay in the DOM (CSS hides them); the canvas stays rendered.
        expect(container.querySelector(".uml-topbar-shell")).not.toBeNull();
        expect(container.querySelector(".uml-tree-pane")).not.toBeNull();
        expect(container.querySelector(".uml-form-pane")).not.toBeNull();
        expect(container.querySelector(".uml-diagram")).not.toBeNull();
    });

    it("exits via the same button, Esc and Alt+Shift+F (AC-123)", async () => {
        const { container } = await mountPanel({ model: createSampleModel() });
        // ① same button
        await enterFs(container);
        await fireEvent.click(fsBtn(container));
        await waitFor(() => expect(isFs(container)).toBe(false));
        expect(fsBtn(container).textContent?.trim()).toBe("⤢ 全屏");
        expect(fsBtn(container).getAttribute("aria-pressed")).toBe("false");
        expect(fsBtn(container).getAttribute("aria-label")).toBe("全屏画布");
        expect(sysBtn(container)).toBeNull();
        expect(hintEl(container)).toBeNull();
        expect(toastText(container)).toBe("已退出画布全屏");
        // ② Esc
        await enterFs(container);
        await fireEvent.keyDown(window, { key: "Escape" });
        await waitFor(() => expect(isFs(container)).toBe(false));
        expect(toastText(container)).toBe("已退出画布全屏");
        // ③ Alt+Shift+F toggles both ways
        await altShiftF();
        await waitFor(() => expect(isFs(container)).toBe(true));
        await altShiftF();
        await waitFor(() => expect(isFs(container)).toBe(false));
        expect(toastText(container)).toBe("已退出画布全屏");
    });

    it("Alt+Shift+F is ignored in fields, dialogs and inline editors, and with extra modifiers (AC-126)", async () => {
        const { container } = await mountPanel({ model: createSampleModel() });
        // Text field focused
        const nameInput = container.querySelector("#uml-model-name") as HTMLInputElement;
        await altShiftF(nameInput);
        expect(isFs(container)).toBe(false);
        // Extra modifiers / other key combinations never toggle
        await altShiftF(window, { ctrlKey: true });
        await altShiftF(window, { metaKey: true });
        await fireEvent.keyDown(window, { key: "F", ctrlKey: true, shiftKey: true });
        await fireEvent.keyDown(window, { key: "F11" });
        expect(isFs(container)).toBe(false);
        // Help dialog open
        await fireEvent.click(container.querySelector("#uml-btn-help") as HTMLElement);
        expect(queryByTestId(container, "help-dialog")).not.toBeNull();
        await altShiftF();
        expect(isFs(container)).toBe(false);
        await fireEvent.click(byTestId(container, "help-ok"));
        // Confirm dialog open
        await fireEvent.click(container.querySelector("#uml-btn-sample") as HTMLElement);
        expect(queryByTestId(container, "confirm-dialog")).not.toBeNull();
        await altShiftF();
        expect(isFs(container)).toBe(false);
        await fireEvent.click(byTestId(container, "confirm-cancel"));
        // Inline rename open (F2) — shortcut is ignored, Esc cancels the rename only
        await fireEvent.click(container.querySelector('[data-sel="classifier:n-order"]') as HTMLElement);
        await fireEvent.keyDown(window, { key: "F2" });
        await waitFor(() => expect(container.querySelector("#inline-rename")).not.toBeNull());
        await altShiftF();
        expect(isFs(container)).toBe(false);
        await fireEvent.keyDown(container.querySelector("#inline-rename") as HTMLElement, { key: "Escape" });
        await waitFor(() => expect(container.querySelector("#inline-rename")).toBeNull());
        expect(isFs(container)).toBe(false);
    });

    it("keeps zoom, scroll position and selection across enter/exit and never writes the model (AC-124, AC-128, AC-129)", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store, plugin } = await mountPanel({ model });
        await fireEvent.click(container.querySelector('[data-sel="classifier:n-order"]') as HTMLElement);
        expect(byTestId(container, "form-title").textContent).toBe("订单 Order");
        await fireEvent.click(container.querySelector("#uml-zoom-in") as HTMLElement);
        await waitFor(() => expect(byTestId(container, "zoom-pct").textContent).toBe("125%"));
        const scroller = container.querySelector(".uml-canvas-scroll") as HTMLElement;
        scroller.scrollLeft = 120;
        scroller.scrollTop = 80;
        const revBefore = store.getState().file.rev;
        const savesBefore = plugin.saveCalls;
        const modelBefore = JSON.stringify(store.getState().file.model);

        await enterFs(container);
        expect(byTestId(container, "zoom-pct").textContent).toBe("125%");
        expect(container.querySelector(".uml-diagram")?.getAttribute("width")).toBe(String(Math.round(layout.width * 1.25)));
        await waitFor(() => expect(scroller.scrollLeft).toBe(120));
        expect(scroller.scrollTop).toBe(80);
        expect(byTestId(container, "form-title").textContent).toBe("订单 Order");

        await fireEvent.click(fsBtn(container));
        await waitFor(() => expect(isFs(container)).toBe(false));
        expect(byTestId(container, "zoom-pct").textContent).toBe("125%");
        await waitFor(() => expect(scroller.scrollLeft).toBe(120));
        expect(scroller.scrollTop).toBe(80);
        expect(byTestId(container, "form-title").textContent).toBe("订单 Order");

        expect(store.getState().file.rev).toBe(revBefore);
        expect(plugin.saveCalls).toBe(savesBefore);
        expect(JSON.stringify(store.getState().file.model)).toBe(modelBefore);
    });

    it("keeps canvas interactions working in fullscreen and resolves Esc in the spec order (AC-125, AC-126)", async () => {
        const { container } = await mountPanel({ model: createSampleModel() });
        await enterFs(container);

        // Select a node on the canvas while fullscreen.
        const node = container.querySelector('.uml-diagram [data-node="n-order"] .uml-nd-box') as Element;
        await fireEvent.pointerDown(node, { button: 0, clientX: 400, clientY: 300 });
        await fireEvent.pointerUp(window, { clientX: 400, clientY: 300 });
        expect(container.querySelector('.uml-diagram [data-node="n-order"]')?.classList.contains("is-selected")).toBe(true);

        // F2 inline rename works; Esc cancels the rename only (still fullscreen).
        await fireEvent.keyDown(window, { key: "F2" });
        await waitFor(() => expect(container.querySelector("#inline-rename")).not.toBeNull());
        await fireEvent.keyDown(container.querySelector("#inline-rename") as HTMLElement, { key: "Escape" });
        await waitFor(() => expect(container.querySelector("#inline-rename")).toBeNull());
        expect(isFs(container)).toBe(true);

        // Double-click on blank canvas opens the create menu; Esc closes the menu only.
        const layout = computeClassLayout(createSampleModel(), "zh");
        const svg = container.querySelector(".uml-diagram") as SVGSVGElement;
        vi.spyOn(svg, "getBoundingClientRect").mockImplementation(
            () =>
                ({
                    left: 0,
                    top: 0,
                    width: layout.width,
                    height: layout.height,
                    right: layout.width,
                    bottom: layout.height,
                    x: 0,
                    y: 0,
                    toJSON: () => ({})
                }) as DOMRect
        );
        let nowMs = 1000;
        vi.spyOn(performance, "now").mockImplementation(() => nowMs);
        nowMs += 10000;
        await fireEvent.pointerDown(svg, { button: 0, clientX: 500, clientY: 250 });
        await fireEvent.pointerUp(window, { clientX: 500, clientY: 250 });
        nowMs += 120;
        await fireEvent.pointerDown(svg, { button: 0, clientX: 500, clientY: 250 });
        await fireEvent.pointerUp(window, { clientX: 500, clientY: 250 });
        nowMs += 10000;
        await waitFor(() => expect(queryByTestId(container, "create-menu")).not.toBeNull());
        await fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
        await waitFor(() => expect(queryByTestId(container, "create-menu")).toBeNull());
        expect(isFs(container)).toBe(true);

        // An active drag is cancelled first — Esc must not also exit fullscreen.
        const before = container.querySelector('.uml-diagram [data-node="n-order"]')?.getAttribute("transform");
        await fireEvent.pointerDown(node, { button: 0, clientX: 400, clientY: 300 });
        await fireEvent.pointerMove(window, { clientX: 460, clientY: 340 });
        expect(container.querySelector('.uml-diagram [data-node="n-order"]')?.getAttribute("transform")).not.toBe(before);
        await fireEvent.keyDown(window, { key: "Escape" });
        expect(isFs(container)).toBe(true);
        expect(container.querySelector('.uml-diagram [data-node="n-order"]')?.getAttribute("transform")).toBe(before);

        // Zoom controls work in fullscreen.
        await fireEvent.click(container.querySelector("#uml-zoom-in") as HTMLElement);
        await waitFor(() => expect(byTestId(container, "zoom-pct").textContent).toBe("125%"));

        // Now Esc has nothing else to close → exits canvas fullscreen.
        await fireEvent.keyDown(window, { key: "Escape" });
        await waitFor(() => expect(isFs(container)).toBe(false));
        expect(toastText(container)).toBe("已退出画布全屏");
    });

    it("system fullscreen: unsupported / rejected / sync-throw paths keep canvas fullscreen and toast (AC-127)", async () => {
        const { container } = await mountPanel({ model: createSampleModel() });
        const panel = panelOf(container);
        await enterFs(container);

        // API missing
        Object.defineProperty(panel, "requestFullscreen", { configurable: true, value: undefined });
        Object.defineProperty(panel, "webkitRequestFullscreen", { configurable: true, value: undefined });
        await fireEvent.click(sysBtn(container) as HTMLElement);
        expect(toastText(container)).toBe("当前环境不支持系统全屏；可继续使用画布全屏（Esc 退出）");
        expect(isFs(container)).toBe(true);

        // Promise reject
        Object.defineProperty(panel, "requestFullscreen", {
            configurable: true,
            value: () => Promise.reject(new Error("denied"))
        });
        await fireEvent.click(sysBtn(container) as HTMLElement);
        await waitFor(() => expect(toastText(container)).toBe("浏览器拒绝了系统全屏请求：仍保持画布全屏（Esc 退出）"));
        expect(isFs(container)).toBe(true);
        expect(sysBtn(container)?.getAttribute("aria-pressed")).toBe("false");

        // Synchronous throw
        Object.defineProperty(panel, "requestFullscreen", {
            configurable: true,
            value: () => {
                throw new Error("boom");
            }
        });
        await fireEvent.click(sysBtn(container) as HTMLElement);
        await waitFor(() => expect(toastText(container)).toBe("浏览器拒绝了系统全屏请求：仍保持画布全屏（Esc 退出）"));
        expect(isFs(container)).toBe(true);
    });

    it("system fullscreen: success syncs aria/text via fullscreenchange, the button exits, and Esc exits system first (AC-127)", async () => {
        const { container } = await mountPanel({ model: createSampleModel() });
        const panel = panelOf(container);
        const doc = document as Document & { exitFullscreen?: () => Promise<void> };
        stubFullscreenElement();
        const request = vi.fn(async () => {
            fsEl = panel;
            document.dispatchEvent(new Event("fullscreenchange"));
        });
        const exit = vi.fn(async () => {
            fsEl = null;
            document.dispatchEvent(new Event("fullscreenchange"));
        });
        Object.defineProperty(panel, "requestFullscreen", { configurable: true, value: request });
        doc.exitFullscreen = exit;

        await enterFs(container);
        const sys = sysBtn(container) as HTMLButtonElement;
        await fireEvent.click(sys);
        expect(request).toHaveBeenCalledTimes(1);
        await waitFor(() => expect(sys.textContent?.trim()).toBe("⛶ 退出系统全屏"));
        expect(sys.getAttribute("aria-pressed")).toBe("true");

        // Click again → exitFullscreen, back to the normal system-fullscreen button.
        await fireEvent.click(sys);
        expect(exit).toHaveBeenCalledTimes(1);
        await waitFor(() => expect(sys.textContent?.trim()).toBe("⛶ 系统全屏"));
        expect(sys.getAttribute("aria-pressed")).toBe("false");
        expect(isFs(container)).toBe(true);

        // Re-enter system fullscreen; the first Esc exits only system fullscreen, the second exits canvas fullscreen.
        await fireEvent.click(sys);
        await waitFor(() => expect(sys.getAttribute("aria-pressed")).toBe("true"));
        await fireEvent.keyDown(window, { key: "Escape" });
        expect(exit).toHaveBeenCalledTimes(2);
        await waitFor(() => expect(sys.getAttribute("aria-pressed")).toBe("false"));
        expect(isFs(container)).toBe(true);
        await fireEvent.keyDown(window, { key: "Escape" });
        await waitFor(() => expect(isFs(container)).toBe(false));
        expect(toastText(container)).toBe("已退出画布全屏");
    });

    it("still handles Esc when the SiYuan host pre-cancels Escape: dialogs, project menu, system and canvas fullscreen, Alt+Shift+F (P0 regression, #67)", async () => {
        const host = installHostEscapeGuard();
        try {
            const { container } = await mountPanel({ model: createSampleModel() });
            const panel = panelOf(container);
            const doc = document as Document & { exitFullscreen?: () => Promise<void> };
            stubFullscreenElement();
            const request = vi.fn(async () => {
                fsEl = panel;
                document.dispatchEvent(new Event("fullscreenchange"));
            });
            const exit = vi.fn(async () => {
                fsEl = null;
                document.dispatchEvent(new Event("fullscreenchange"));
            });
            Object.defineProperty(panel, "requestFullscreen", { configurable: true, value: request });
            doc.exitFullscreen = exit;

            // Help dialog: Esc closes it even though the host already called preventDefault().
            await fireEvent.click(container.querySelector("#uml-btn-help") as HTMLElement);
            expect(queryByTestId(container, "help-dialog")).not.toBeNull();
            await fireEvent.keyDown(window, { key: "Escape" });
            await waitFor(() => expect(queryByTestId(container, "help-dialog")).toBeNull());

            // Confirm dialog.
            await fireEvent.click(container.querySelector("#uml-btn-sample") as HTMLElement);
            expect(queryByTestId(container, "confirm-dialog")).not.toBeNull();
            await fireEvent.keyDown(window, { key: "Escape" });
            await waitFor(() => expect(queryByTestId(container, "confirm-dialog")).toBeNull());

            // Export dialog.
            await fireEvent.click(container.querySelector("#uml-btn-export") as HTMLElement);
            await waitFor(() => expect(queryByTestId(container, "export-dialog")).not.toBeNull());
            await fireEvent.keyDown(window, { key: "Escape" });
            await waitFor(() => expect(queryByTestId(container, "export-dialog")).toBeNull());

            // Project menu.
            await fireEvent.click(container.querySelector("#uml-btn-proj-menu") as HTMLElement);
            await waitFor(() => expect(queryByTestId(container, "project-menu")).not.toBeNull());
            await fireEvent.keyDown(window, { key: "Escape" });
            await waitFor(() => expect(queryByTestId(container, "project-menu")).toBeNull());

            // Canvas fullscreen: Alt+Shift+F toggles both ways; Esc exits.
            await altShiftF();
            await waitFor(() => expect(isFs(container)).toBe(true));
            await altShiftF();
            await waitFor(() => expect(isFs(container)).toBe(false));
            await enterFs(container);
            await fireEvent.keyDown(window, { key: "Escape" });
            await waitFor(() => expect(isFs(container)).toBe(false));
            expect(toastText(container)).toBe("已退出画布全屏");

            // System fullscreen: first Esc exits only system fullscreen, second exits canvas fullscreen.
            await enterFs(container);
            await fireEvent.click(sysBtn(container) as HTMLElement);
            await waitFor(() => expect(sysBtn(container)?.getAttribute("aria-pressed")).toBe("true"));
            await fireEvent.keyDown(window, { key: "Escape" });
            expect(exit).toHaveBeenCalledTimes(1);
            await waitFor(() => expect(sysBtn(container)?.getAttribute("aria-pressed")).toBe("false"));
            expect(isFs(container)).toBe(true);
            await fireEvent.keyDown(window, { key: "Escape" });
            await waitFor(() => expect(isFs(container)).toBe(false));

            // The host guard really did pre-cancel every Escape the plugin then handled.
            expect(host.calls.length).toBeGreaterThanOrEqual(7);
            expect(host.calls.every((event) => event.defaultPrevented)).toBe(true);
        } finally {
            host.dispose();
        }
    });

    it("a drag-cancel Esc under the host pre-cancel only cancels the drag; the next Esc exits fullscreen (#67)", async () => {
        const host = installHostEscapeGuard();
        try {
            const { container } = await mountPanel({ model: createSampleModel() });
            await enterFs(container);
            const node = container.querySelector('.uml-diagram [data-node="n-order"] .uml-nd-box') as Element;
            const nodeGroup = () => container.querySelector('.uml-diagram [data-node="n-order"]') as Element;
            const before = nodeGroup().getAttribute("transform");
            await fireEvent.pointerDown(node, { button: 0, clientX: 400, clientY: 300 });
            await fireEvent.pointerMove(window, { clientX: 460, clientY: 340 });
            expect(nodeGroup().getAttribute("transform")).not.toBe(before);

            // First Esc: host pre-cancels it; ClassPreview cancels the drag and the panel leaves fullscreen alone.
            await fireEvent.keyDown(window, { key: "Escape" });
            expect(isFs(container)).toBe(true);
            expect(nodeGroup().getAttribute("transform")).toBe(before);

            // Second Esc (drag state settled): now exits canvas fullscreen.
            await waitFor(() => expect(nodeGroup().getAttribute("transform")).toBe(before));
            await fireEvent.keyDown(window, { key: "Escape" });
            await waitFor(() => expect(isFs(container)).toBe(false));
            expect(host.calls.length).toBe(2);
        } finally {
            host.dispose();
        }
    });

    it("shows English labels when the UI locale is en_US", async () => {
        const { container } = await mountPanel({ model: createSampleModel(), lang: "en_US" });
        expect(container.querySelector('.uml-zoom-tools[role="toolbar"]')?.getAttribute("aria-label")).toBe("Canvas zoom, layout, panes and fullscreen");
        expect(fsBtn(container).textContent?.trim()).toBe("⤢ Fullscreen");
        expect(fsBtn(container).getAttribute("aria-label")).toBe("Fullscreen canvas");
        await enterFs(container);
        expect(fsBtn(container).textContent?.trim()).toBe("Exit fullscreen");
        expect(fsBtn(container).getAttribute("aria-label")).toBe("Exit fullscreen");
        expect(sysBtn(container)?.textContent?.trim()).toBe("⛶ System fullscreen");
        expect(hintEl(container)?.textContent?.trim()).toBe("Canvas fullscreen · property form hidden · Esc exits");
        expect(toastText(container)).toBe("Canvas fullscreen on (Esc or “Exit fullscreen” to leave)");
        await fireEvent.click(fsBtn(container));
        await waitFor(() => expect(isFs(container)).toBe(false));
        expect(toastText(container)).toBe("Canvas fullscreen off");
    });
});

describe("project changes exit canvas fullscreen (AC-128)", () => {
    function seedProjects(): Record<string, unknown> {
        const modelFile = (name: string) => {
            const model = createSampleModel();
            model.name = name;
            return { schemaVersion: 4, rev: 1, updatedAt: "2026-12-16T08:00:00.000Z", model };
        };
        return {
            "index.json": {
                schemaVersion: 4,
                rev: 1,
                activeProjectId: "prj-a",
                projects: [
                    { id: "prj-a", name: "甲", createdAt: "2026-12-16T08:00:00.000Z" },
                    { id: "prj-b", name: "乙", createdAt: "2026-12-16T08:00:00.000Z" }
                ]
            },
            "projects/prj-a.json": modelFile("甲"),
            "projects/prj-b.json": modelFile("乙")
        };
    }

    function rowAct(container: HTMLElement, name: string, act: "pick" | "rename" | "dup" | "del"): HTMLButtonElement {
        const rows = Array.from(container.querySelectorAll('[data-testid="project-row"]')) as HTMLElement[];
        const row = rows.find((candidate) => (candidate.querySelector(".uml-proj-row-name")?.textContent ?? "").trim() === name);
        if (!row) {
            throw new Error(`project row not found: ${name}`);
        }
        return row.querySelector(`[data-proj-act="${act}"]`) as HTMLButtonElement;
    }

    async function openProjMenu(container: HTMLElement): Promise<void> {
        await fireEvent.click(container.querySelector("#uml-btn-proj-menu") as HTMLElement);
        await waitFor(() => expect(queryByTestId(container, "project-menu")).not.toBeNull());
    }

    it("exits fullscreen on switch, create, copy and delete, and keeps the state out of storage", async () => {
        const plugin = fakePlugin(seedProjects());
        const { container } = await mountPanel({ plugin });

        // Switch
        await enterFs(container);
        await openProjMenu(container);
        await fireEvent.click(rowAct(container, "乙", "pick"));
        await waitFor(() => expect(toastText(container)).toBe("已切换到工程「乙」"));
        expect(isFs(container)).toBe(false);
        expect(fsBtn(container).getAttribute("aria-pressed")).toBe("false");

        // Create
        await enterFs(container);
        await openProjMenu(container);
        await fireEvent.click(byTestId(container, "project-new"));
        await waitFor(() => expect(toastText(container)).toBe("已新建工程「未命名工程」"));
        expect(isFs(container)).toBe(false);

        // Copy
        await enterFs(container);
        await openProjMenu(container);
        await fireEvent.click(rowAct(container, "乙", "dup"));
        await waitFor(() => expect(toastText(container)).toBe("已复制为工程「乙 副本」"));
        expect(isFs(container)).toBe(false);

        // Delete (confirm dialog → the active project is deleted)
        await enterFs(container);
        await openProjMenu(container);
        await fireEvent.click(rowAct(container, "乙 副本", "del"));
        await fireEvent.click(byTestId(container, "confirm-ok"));
        await waitFor(() => expect(toastText(container)).toBe("已删除工程「乙 副本」"));
        expect(isFs(container)).toBe(false);

        // The fullscreen state was never persisted (not part of the model / files).
        expect(JSON.stringify(plugin.files)).not.toContain("uml-canvas-fs");
    });
});

describe("canvas fullscreen CSS (v1.6 §12)", () => {
    const scss = readFileSync("src/index.scss", "utf8");

    it("hides the top bar, tree, form and caption/hint in fullscreen while the toolbar stays", () => {
        expect(scss).toMatch(/\.uml-model-panel\.uml-canvas-fs\s+\.uml-topbar-shell/);
        expect(scss).toMatch(/\.uml-model-panel\.uml-canvas-fs\s+\.uml-tree-pane/);
        expect(scss).toMatch(/\.uml-model-panel\.uml-canvas-fs\s+\.uml-form-pane/);
        expect(scss).toMatch(/\.uml-model-panel\.uml-canvas-fs\s+#uml-canvas-caption/);
        expect(scss).toMatch(/\.uml-model-panel\.uml-canvas-fs\s+\.uml-cap-hint/);
        expect(scss).toMatch(/\.uml-model-panel\.uml-canvas-fs\s+\.uml-workspace\s*\{[^}]*padding:\s*0/);
        expect(scss).toMatch(/\.uml-model-panel\.uml-canvas-fs\s+\.uml-canvas-pane\s*\{[^}]*border:\s*0/);
        expect(scss).toMatch(/\.uml-canvas-fs-hint/);
        expect(scss).toMatch(/@media\s*\(max-width:\s*720px\)\s*\{[^}]*\.uml-canvas-fs-hint\s*\{[^}]*display:\s*none/);
    });
});

describe("help dialog v0.4.0 entries (AC-131)", () => {
    it("lists the canvas fullscreen and ＋ handle entries plus the v1.7 / Demo v9 / v10 foot in Chinese, keeping old sections", async () => {
        const { container } = await mountPanel();
        await fireEvent.click(container.querySelector("#uml-btn-help") as HTMLElement);
        const text = byTestId(container, "help-dialog").textContent ?? "";
        // New v0.4.0 section
        expect(text).toContain("v0.4.0 画布全屏、＋ 把手与连线自由拖动");
        expect(text).toContain("「⤢ 全屏」或按 Alt+Shift+F");
        expect(text).toContain("顶栏、左树、右栏表单与画布提示收起");
        expect(text).toContain("缩放比例、滚动位置与选中状态保留");
        expect(text).toContain("点同一按钮「退出全屏」、按 Esc 或再按 Alt+Shift+F");
        expect(text).toContain("Esc 依次取消拖动 → 关弹窗 / 菜单 → 退系统全屏 → 退画布全屏");
        expect(text).toContain("「⛶ 系统全屏」走浏览器 Fullscreen API");
        expect(text).toContain("全屏状态不持久化");
        expect(text).toContain("约 90ms 才显示");
        expect(text).toContain("延迟约 400ms 才隐藏");
        expect(text).toContain("可见圆半径 8.5px、可点热区直径 24px");
        expect(text).toContain("＋ 热区优先于 8 个改大小手柄");
        expect(text).toContain("备注标签 / 虚线仍在最上层");
        // Foot names the frozen spec and Demo v9 / v10
        expect(text).toContain("v1.7 正式版 §12");
        expect(text).toContain("§13");
        expect(text).toContain("§14");
        expect(text).toContain("Demo v9 / v10");
        // Old entries stay
        expect(text).toContain("v0.3.0 备注与兼容说明");
        expect(text).toContain("备注仅 0.3.0 及以上识别");
        expect(text).toContain("v0.2.0 多工程与兼容说明");
        expect(text).toContain("已确认口径");
        expect(text).not.toContain("后续规划");
    });

    it("lists the v0.4.0 entries and foot in English", async () => {
        const { container } = await mountPanel({ lang: "en_US" });
        await fireEvent.click(container.querySelector("#uml-btn-help") as HTMLElement);
        const text = byTestId(container, "help-dialog").textContent ?? "";
        expect(text).toContain("v0.4.0 canvas fullscreen, ＋ handle & route dragging");
        expect(text).toContain("“⤢ Fullscreen” at the right end of the canvas toolbar or press Alt+Shift+F");
        expect(text).toContain("zoom, scroll position and selection are kept across enter / exit");
        expect(text).toContain("the same button “Exit fullscreen”, Esc, or Alt+Shift+F again");
        expect(text).toContain("“⛶ System fullscreen” in the fullscreen toolbar uses the browser Fullscreen API");
        expect(text).toContain("Fullscreen never persists");
        expect(text).toContain("for ~90ms");
        expect(text).toContain("400ms grace");
        expect(text).toContain("the visible circle is 8.5px and the clickable hot zone is 24px across");
        expect(text).toContain("wins over the 8 resize handles");
        expect(text).toContain("note labels / dashed lines stay on top");
        expect(text).toContain("spec v1.7 (final) §12");
        expect(text).toContain("§13");
        expect(text).toContain("§14");
        expect(text).toContain("Demo v9 / v10");
        expect(text).toContain("v0.3.0 notes & compatibility");
        expect(text).toContain("v0.2.0 projects & compatibility");
    });
});
