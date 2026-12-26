import { fireEvent } from "@testing-library/svelte";
import { describe, expect, it } from "vitest";
import { createSampleModel } from "@/model/uml/sample";
import { byTestId, mountPanel, queryByTestId } from "./helpers";

const sample = createSampleModel;

// v0.12.0 adds real sequence diagrams (规格 v1.17 §25); only the other future-only kinds stay forbidden.
const FORBIDDEN_PLACEHOLDER_COPY = [
    "活动图",
    "即将支持",
    "后续版本规划",
    "Activity Diagram",
    "Coming soon",
    "Roadmap"
];

function expectNoPlaceholderCopy(text: string): void {
    for (const forbidden of FORBIDDEN_PLACEHOLDER_COPY) {
        expect(text, `unexpected placeholder copy: ${forbidden}`).not.toContain(forbidden);
    }
}

describe("no diagram-type tabs or placeholders (AC-34)", () => {
    it("renders the class modeling workspace directly without tabs or placeholder pages (zh)", async () => {
        const { container, store } = await mountPanel({ model: sample() });
        // v1.10 §20.2 / v1.17 §25.2: real view tabs 类图 | 用例图 | 时序图 (no placeholder / future pages).
        const tabs = container.querySelectorAll('[role="tab"]');
        expect(tabs).toHaveLength(3);
        expect(tabs[0].textContent).toBe("类图");
        expect(tabs[1].textContent).toBe("用例图");
        expect(tabs[2].textContent).toBe("时序图");
        expect(container.querySelector("#uml-future-view")).toBeNull();
        expect(queryByTestId(container, "empty-state")).toBeNull();
        const workspace = container.querySelector("#uml-workspace") as HTMLElement;
        expect(workspace.hasAttribute("hidden")).toBe(false);
        expectNoPlaceholderCopy(container.textContent ?? "");

        // Top bar keeps brand, model name and the three actions — all usable.
        expect(container.querySelector(".uml-brand-name")?.textContent).toBe("UML-DDD");
        const nameInput = container.querySelector("#uml-model-name") as HTMLInputElement;
        expect(nameInput.disabled).toBe(false);
        await fireEvent.input(nameInput, { target: { value: "新名称" } });
        expect(store.getState().file.model.name).toBe("新名称");
        const sampleBtn = container.querySelector("#uml-btn-sample") as HTMLButtonElement;
        expect(sampleBtn.disabled).toBe(false);
        expect(sampleBtn.title).toBe("");
        const exportBtn = container.querySelector("#uml-btn-export") as HTMLButtonElement;
        expect(exportBtn.disabled).toBe(false);
        expect(exportBtn.title).toBe("");
        await fireEvent.click(exportBtn);
        expect(queryByTestId(container, "export-dialog")).not.toBeNull();
        await fireEvent.keyDown(window, { key: "Escape" });
        expect(queryByTestId(container, "export-dialog")).toBeNull();

        // Help dialog drops the roadmap section and any placeholder copy.
        await fireEvent.click(container.querySelector("#uml-btn-help") as HTMLElement);
        const help = byTestId(container, "help-dialog");
        expectNoPlaceholderCopy(help.textContent ?? "");
        expect(help.textContent).not.toContain("后续规划");
        await fireEvent.keyDown(window, { key: "Escape" });
        expect(queryByTestId(container, "help-dialog")).toBeNull();
    });

    it("shows the empty state directly on an empty model (workspace never hidden)", async () => {
        const { container } = await mountPanel();
        const workspace = container.querySelector("#uml-workspace") as HTMLElement;
        expect(workspace.hasAttribute("hidden")).toBe(false);
        expect(queryByTestId(container, "empty-state")).not.toBeNull();
        expect(container.querySelector("#uml-future-view")).toBeNull();
        expect(container.querySelectorAll('[role="tab"]')).toHaveLength(3);
        expectNoPlaceholderCopy(container.textContent ?? "");
    });
});

describe("English UI (AC-27)", () => {
    it("renders English chrome, form labels and toasts", async () => {
        const { container } = await mountPanel({ model: sample(), lang: "en_US" });
        expect(container.querySelector(".uml-brand-name")?.textContent).toBe("UML-DDD");
        expect(byTestId(container, "tree-counts").textContent).toBe("3 bounded contexts · 5 classes · 1 interface");
        expect(container.querySelector("#uml-model-name")?.getAttribute("placeholder")).toBe("Untitled project");
        const tabs = container.querySelectorAll('[role="tab"]');
        expect(tabs[0].textContent).toBe("Class Diagram");
        expect(tabs[1].textContent).toBe("Use Case Diagram");
        expect(tabs[2].textContent).toBe("Sequence Diagram");
        expect(container.querySelector("#uml-btn-help")?.textContent).toBe("Notes & scope");
        expect(container.querySelector("#uml-btn-sample")?.textContent).toBe("Load sample");
        expect(container.querySelector("#uml-btn-export")?.textContent?.trim()).toBe("Export .drawio");
        expect(byTestId(container, "canvas-caption").textContent).toContain("Live preview · Class diagram");
        expectNoPlaceholderCopy(container.textContent ?? "");

        // Member editor placeholders and relational form labels in English.
        await fireEvent.click(container.querySelector('[data-sel="classifier:n-channel"]') as HTMLElement);
        expect(container.querySelector(".uml-fkind")?.textContent).toContain("Interface");
        expect((container.querySelector('[data-role="quick"][data-list="attributes"]') as HTMLInputElement).placeholder).toBe("- timeout: int");
        await fireEvent.pointerDown(container.querySelector('.uml-diagram [data-edge="e-order-pay"]') as Element, { button: 0 });
        expect(container.querySelector(".uml-fkind")?.textContent).toContain("Dependency");
        const multLabel = container.querySelector('label[for="uml-mult-from"]')?.textContent ?? "";
        expect(multLabel).toContain("Source multiplicity");
        expect(multLabel).toContain("Choose or type");
        const input = container.querySelector("#uml-mult-from") as HTMLInputElement;
        expect(input.placeholder).toBe("e.g. 1 / 0..* / n (type any)");
        await fireEvent.click(input);
        expect(container.querySelector("#uml-mult-from-list [role='option']")?.textContent).toContain("(None)");

        // English failure reason for a duplicate relation.
        await fireEvent.click(container.querySelector('[data-sel="classifier:n-order"]') as HTMLElement);
        await fireEvent.click(container.querySelector('[data-act="toggle-relbox"]') as HTMLElement);
        await fireEvent.change(container.querySelector('[data-role="newrel-target"]') as HTMLSelectElement, { target: { value: "n-order-item" } });
        await fireEvent.click(container.querySelector('[data-act="add-rel-confirm"]') as HTMLElement);
        expect(byTestId(container, "toast").textContent).toBe("Created Association relation");
        await fireEvent.click(container.querySelector('[data-sel="classifier:n-order"]') as HTMLElement);
        await fireEvent.click(container.querySelector('[data-act="toggle-relbox"]') as HTMLElement);
        await fireEvent.change(container.querySelector('[data-role="newrel-target"]') as HTMLSelectElement, { target: { value: "n-order-item" } });
        await fireEvent.click(container.querySelector('[data-act="add-rel-confirm"]') as HTMLElement);
        expect(byTestId(container, "toast").textContent).toBe("Cannot add: A “Association” relation already exists (订单 Order → 订单行 OrderItem)");
    });

    it("renders the help dialog in English without the roadmap section and closes with Esc", async () => {
        const { container } = await mountPanel({ lang: "en_US" });
        await fireEvent.click(container.querySelector("#uml-btn-help") as HTMLElement);
        const dialog = byTestId(container, "help-dialog");
        expect(dialog.querySelector("h4")?.textContent).toBe("Notes & confirmed scope");
        expect(dialog.textContent).toContain("What this panel can do");
        expect(dialog.textContent).not.toContain("Roadmap");
        expectNoPlaceholderCopy(dialog.textContent ?? "");
        await fireEvent.keyDown(window, { key: "Escape" });
        expect(queryByTestId(container, "help-dialog")).toBeNull();
    });
});
