import { fireEvent, render } from "@testing-library/svelte";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setMessages } from "@/i18n";
import { initialUpdateState, type PluginUpdateState } from "@/model/pluginUpdate";
import UpdateNoticeButton from "@/ui/UpdateNoticeButton.svelte";

// ---- v1.13 §22.4.3 C2 入口与状态 (AC-333 / AC-334) ----
// Desktop-only pill ported from the verified daily-todo-kanban tests; copy
// follows §22.6.1 (画布与工程数据).

const ZH = {
    updateRetry: "重试更新",
    updateTo: "更新到 v{version}",
    updateShort: "更新 v{version}",
    updateHint: "更新到 v{version}（不会影响画布与工程数据）",
    updateInProgress: "正在更新…",
    updateRetryAria: "重试更新到 v{version}",
    updateFailed: "更新到 v{version} 失败：{reason}",
    updateFailedNoReason: "更新到 v{version} 失败，请稍后重试",
    updateSuccess: "已更新到 v{version}"
};

const EN = {
    updateRetry: "Retry update",
    updateTo: "Update to v{version}",
    updateShort: "Update v{version}",
    updateHint: "Update to v{version} (your canvas and project data are unaffected)",
    updateInProgress: "Updating…",
    updateRetryAria: "Retry updating to v{version}",
    updateFailed: "Failed to update to v{version}: {reason}",
    updateFailedNoReason: "Failed to update to v{version}; please try again later",
    updateSuccess: "Updated to v{version}"
};

function useZh(): void {
    setMessages(ZH, "zh_CN");
}

function useEn(): void {
    setMessages(EN, "en_US");
}

function stateWith(overrides: Partial<PluginUpdateState>): PluginUpdateState {
    return { ...initialUpdateState("0.9.0"), ...overrides };
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe("UpdateNoticeButton — desktop pill", () => {
    it.each(["idle", "checking"] as const)("renders nothing while %s (no placeholder)", (phase) => {
        useZh();
        const { container, queryByTestId } = render(UpdateNoticeButton, {
            props: { state: stateWith({ phase }), onUpdate: vi.fn() }
        });
        expect(queryByTestId("update-pill")).toBeNull();
        expect(container.querySelector(".update-pill")).toBeNull();
        expect(container.querySelectorAll("button")).toHaveLength(0);
    });

    it("shows the update caption with the upload icon and hint title", async () => {
        useZh();
        const onUpdate = vi.fn();
        const { getByTestId } = render(UpdateNoticeButton, {
            props: { state: stateWith({ phase: "available", latestVersion: "0.9.1" }), onUpdate }
        });
        const button = getByTestId("update-pill") as HTMLButtonElement;
        expect(button.tagName).toBe("BUTTON");
        expect(button.getAttribute("type")).toBe("button");
        expect(button.textContent?.trim()).toBe("更新到 v0.9.1");
        expect(button.dataset.state).toBe("available");
        expect(button.title).toBe("更新到 v0.9.1（不会影响画布与工程数据）");
        expect(button.getAttribute("aria-label")).toBeNull();
        expect(button.getAttribute("aria-busy")).toBeNull();
        expect(button.disabled).toBe(false);
        expect(button.classList.contains("update-pill")).toBe(true);
        expect(button.classList.contains("is-failed")).toBe(false);
        // upload icon: 14px svg with circle + arrow path
        const svg = button.querySelector("svg");
        expect(svg).not.toBeNull();
        expect(svg?.getAttribute("width")).toBe("14");
        expect(button.querySelectorAll("svg path")).toHaveLength(1);
        await fireEvent.click(button);
        expect(onUpdate).toHaveBeenCalledTimes(1);
    });

    it("shows a spinner, disables and sets aria-busy while updating", async () => {
        useZh();
        const onUpdate = vi.fn();
        const { getByTestId, container } = render(UpdateNoticeButton, {
            props: { state: stateWith({ phase: "updating", latestVersion: "0.9.1" }), onUpdate }
        });
        const button = getByTestId("update-pill") as HTMLButtonElement;
        expect(button.textContent?.trim()).toBe("正在更新…");
        expect(button.dataset.state).toBe("updating");
        expect(button.disabled).toBe(true);
        expect(button.getAttribute("aria-busy")).toBe("true");
        expect(button.getAttribute("aria-label")).toBeNull();
        expect(button.title).toBe("正在更新…");
        expect(container.querySelector(".update-spinner")).not.toBeNull();
        await fireEvent.click(button);
        expect(onUpdate).not.toHaveBeenCalled();
    });

    it("shows the amber retry state with the retry icon and accessible name", async () => {
        useZh();
        const onUpdate = vi.fn();
        const { getByTestId } = render(UpdateNoticeButton, {
            props: { state: stateWith({ phase: "failed", latestVersion: "0.9.1", error: "network timeout" }), onUpdate }
        });
        const button = getByTestId("update-pill") as HTMLButtonElement;
        expect(button.textContent?.trim()).toBe("重试更新");
        expect(button.dataset.state).toBe("failed");
        expect(button.classList.contains("is-failed")).toBe(true);
        expect(button.getAttribute("aria-label")).toBe("重试更新到 v0.9.1");
        expect(button.title).toBe("重试更新到 v0.9.1");
        expect(button.disabled).toBe(false);
        expect(button.getAttribute("aria-busy")).toBeNull();
        expect(button.querySelector("svg")).not.toBeNull();
        await fireEvent.click(button);
        expect(onUpdate).toHaveBeenCalledTimes(1);
    });

    it("renders the English copy for available / updating / failed states", () => {
        useEn();
        try {
            const available = render(UpdateNoticeButton, {
                props: { state: stateWith({ phase: "available", latestVersion: "0.9.1" }), onUpdate: vi.fn() }
            });
            const pill = available.getByTestId("update-pill") as HTMLButtonElement;
            expect(pill.textContent?.trim()).toBe("Update to v0.9.1");
            expect(pill.title).toBe("Update to v0.9.1 (your canvas and project data are unaffected)");
            available.unmount();

            const updating = render(UpdateNoticeButton, {
                props: { state: stateWith({ phase: "updating", latestVersion: "0.9.1" }), onUpdate: vi.fn() }
            });
            expect(updating.getByTestId("update-pill").textContent?.trim()).toBe("Updating…");
            updating.unmount();

            const failed = render(UpdateNoticeButton, {
                props: { state: stateWith({ phase: "failed", latestVersion: "0.9.1", error: "x" }), onUpdate: vi.fn() }
            });
            const retry = failed.getByTestId("update-pill") as HTMLButtonElement;
            expect(retry.textContent?.trim()).toBe("Retry update");
            expect(retry.getAttribute("aria-label")).toBe("Retry updating to v0.9.1");
            expect(retry.title).toBe("Retry updating to v0.9.1");
        } finally {
            useZh();
        }
    });
});

describe("UpdateNoticeButton — pill appearance & contrast tokens (AC-333)", () => {
    const source = readFileSync("src/ui/UpdateNoticeButton.svelte", "utf8");

    it("uses the board's pill geometry and accent token (28px / 4px radius / 12px 600 / 14px icon + 4px gap / nowrap)", () => {
        expect(source).toContain("height: 28px;");
        expect(source).toContain("border-radius: 4px;");
        expect(source).toContain("font-size: 12px;");
        expect(source).toContain("font-weight: 600;");
        expect(source).toContain("gap: 4px;");
        expect(source).toContain("white-space: nowrap;");
        // accent through the panel's own CSS variable (dark theme follows --b3-*)
        expect(source).toContain("var(--uml-accent, #2563eb)");
        expect(source).toContain("55%, var(--b3-border-color");
        expect(source).toContain("10%, var(--b3-theme-background");
        expect(source).not.toContain("--daily-todo-accent");
    });

    it("uses the accessible amber text colour in light theme and keeps the dark override", () => {
        expect(source).toContain("color: #92400e;");
        expect(source).not.toContain("#b45309");
        expect(source).toContain(':global([data-theme-mode="dark"]) .update-pill.is-failed');
        expect(source).toContain("color: #fcd34d;");
        expect(source).toContain("color-mix(in srgb, #d97706 55%");
        expect(source).toContain("color-mix(in srgb, #d97706 12%");
    });

    it("spins the 12px indicator at 0.8s linear and stops it for prefers-reduced-motion", () => {
        expect(source).toContain("width: 12px;");
        expect(source).toContain("height: 12px;");
        expect(source).toContain("animation: update-spin 0.8s linear infinite;");
        expect(source).toContain("@media (prefers-reduced-motion: reduce)");
        expect(source).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.update-spinner\s*\{\s*animation: none;/);
    });
});
