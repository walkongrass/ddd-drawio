import { fireEvent } from "@testing-library/svelte";
import { describe, expect, it } from "vitest";
import { createSampleModel } from "@/model/uml/sample";
import { byTestId, mountPanel, queryByTestId } from "./helpers";

const sample = createSampleModel;

describe("diagram type switcher and reserved placeholders (AC-33)", () => {
    it("defaults to the class diagram and switches to the activity / sequence placeholders without losing state", async () => {
        const { container, store } = await mountPanel({ model: sample() });
        const classTab = container.querySelector("#uml-tab-class") as HTMLButtonElement;
        const activityTab = container.querySelector("#uml-tab-activity") as HTMLButtonElement;
        const sequenceTab = container.querySelector("#uml-tab-sequence") as HTMLButtonElement;
        expect(classTab.getAttribute("role")).toBe("tab");
        expect(classTab.getAttribute("aria-selected")).toBe("true");
        expect(classTab.parentElement?.getAttribute("role")).toBe("tablist");
        expect(activityTab.textContent).toBe("活动图即将支持");
        expect(sequenceTab.textContent).toBe("时序图即将支持");

        // Select a classifier so we can verify the selection survives the switch.
        await fireEvent.click(container.querySelector('[data-sel="classifier:n-product"]') as HTMLElement);
        expect(byTestId(container, "form-title").textContent).toBe("商品 Product");

        await fireEvent.click(activityTab);
        expect(activityTab.getAttribute("aria-selected")).toBe("true");
        expect(classTab.getAttribute("aria-selected")).toBe("false");
        expect((container.querySelector("#uml-workspace") as HTMLElement).hasAttribute("hidden")).toBe(true);
        const future = container.querySelector("#uml-future-view") as HTMLElement;
        expect(future).not.toBeNull();
        expect(future.getAttribute("data-kind")).toBe("activity");
        expect(future.textContent).toContain("即将支持 · 后续版本规划");
        expect(future.querySelector("h3")?.textContent).toBe("活动图 Activity Diagram");
        expect(future.querySelector(".uml-future-sub")?.textContent).toContain("用于描述业务流程或操作步骤的先后顺序");
        expect(future.querySelector(".uml-future-en")?.textContent).toContain("Activity Diagram — coming in a future version");
        expect(future.querySelectorAll(".uml-future-sketch svg")).toHaveLength(1);
        expect(future.querySelector(".uml-future-sketch svg")?.getAttribute("aria-label")).toBe("活动图示意");
        expect(Array.from(future.querySelectorAll(".uml-future-list li")).map((li) => li.textContent)).toEqual([
            "计划支持：活动（Action）、判断 / 合并、分叉 / 汇合、开始 / 结束、泳道；自动布局并导出 .drawio。",
            "与类图同样的三栏方式：左侧模型结构、中间实时预览、右侧属性表单；在顶栏切换图类型即可进入。",
            "当前版本只开放类图；本页为预留入口，不可建模、不可导出，具体范围与排期以后续版本规划为准。"
        ]);
        // Placeholder mode: model name / sample / export disabled with tooltips; help stays enabled.
        const nameInput = container.querySelector("#uml-model-name") as HTMLInputElement;
        expect(nameInput.disabled).toBe(true);
        const sampleBtn = container.querySelector("#uml-btn-sample") as HTMLButtonElement;
        expect(sampleBtn.disabled).toBe(true);
        expect(sampleBtn.title).toBe("活动图为后续版本规划，当前占位入口暂不可用");
        const exportBtn = container.querySelector("#uml-btn-export") as HTMLButtonElement;
        expect(exportBtn.disabled).toBe(true);
        expect(exportBtn.title).toBe("活动图为后续版本规划，暂不可导出");
        const helpBtn = container.querySelector("#uml-btn-help") as HTMLButtonElement;
        expect(helpBtn.disabled).toBe(false);
        await fireEvent.click(helpBtn);
        expect(queryByTestId(container, "help-dialog")).not.toBeNull();
        await fireEvent.click(byTestId(container, "help-ok"));
        expect(queryByTestId(container, "help-dialog")).toBeNull();

        // Model data is untouched by the placeholder page.
        expect(store.getState().file.model.classifiers).toHaveLength(6);

        // Switch to sequence.
        await fireEvent.click(sequenceTab);
        expect(container.querySelector("#uml-future-view")?.getAttribute("data-kind")).toBe("sequence");
        expect(container.querySelector("#uml-future-view h3")?.textContent).toBe("时序图 Sequence Diagram");
        expect(container.querySelector(".uml-future-sketch svg")?.getAttribute("aria-label")).toBe("时序图示意");
        expect((container.querySelector("#uml-btn-sample") as HTMLButtonElement).title).toBe("时序图为后续版本规划，当前占位入口暂不可用");

        // Back to class via the top-bar tab: model, selection and preview are preserved.
        await fireEvent.click(classTab);
        expect((container.querySelector("#uml-workspace") as HTMLElement).hasAttribute("hidden")).toBe(false);
        expect(container.querySelector("#uml-future-view")).toBeNull();
        expect(byTestId(container, "form-title").textContent).toBe("商品 Product");
        expect(container.querySelectorAll(".uml-diagram .uml-node")).toHaveLength(6);
        expect((container.querySelector("#uml-model-name") as HTMLInputElement).disabled).toBe(false);
        expect((container.querySelector("#uml-btn-sample") as HTMLButtonElement).disabled).toBe(false);

        // Also test the in-placeholder “返回类图” button.
        await fireEvent.click(sequenceTab);
        await fireEvent.click(byTestId(container, "future-back"));
        expect((container.querySelector("#uml-workspace") as HTMLElement).hasAttribute("hidden")).toBe(false);
        expect(container.querySelector("#uml-tab-class")?.getAttribute("aria-selected")).toBe("true");
        expect(byTestId(container, "form-title").textContent).toBe("商品 Product");
    });

    it("shows the empty workspace hidden while on a placeholder page", async () => {
        const { container } = await mountPanel();
        await fireEvent.click(container.querySelector("#uml-tab-activity") as HTMLElement);
        expect(container.querySelector("#uml-future-view")).not.toBeNull();
        expect(queryByTestId(container, "empty-state")).not.toBeNull(); // still mounted, just hidden
        await fireEvent.click(container.querySelector("#uml-tab-class") as HTMLElement);
        expect((container.querySelector("#uml-workspace") as HTMLElement).hasAttribute("hidden")).toBe(false);
        expect(queryByTestId(container, "empty-state")).not.toBeNull();
    });
});

describe("English UI (AC-27)", () => {
    it("renders English chrome, tabs, placeholders and toasts", async () => {
        const { container } = await mountPanel({ model: sample(), lang: "en_US" });
        expect(container.querySelector(".uml-brand-name")?.textContent).toBe("UML Class Diagram");
        expect(byTestId(container, "tree-counts").textContent).toBe("3 packages · 5 classes · 1 interfaces");
        expect(container.querySelector("#uml-model-name")?.getAttribute("placeholder")).toBe("Untitled model");
        const tabs = Array.from(container.querySelectorAll('[role="tab"]')).map((t) => t.textContent);
        expect(tabs).toEqual(["Class Diagram", "ActivityComing soon", "SequenceComing soon"]);
        expect(container.querySelector("#uml-btn-help")?.textContent).toBe("Notes & scope");
        expect(container.querySelector("#uml-btn-sample")?.textContent).toBe("Load sample");
        expect(container.querySelector("#uml-btn-export")?.textContent?.trim()).toBe("Export .drawio");
        expect(byTestId(container, "canvas-caption").textContent).toContain("Live preview · Class diagram");

        // Placeholder page in English: title + English sub, no duplicated English line.
        await fireEvent.click(container.querySelector("#uml-tab-activity") as HTMLElement);
        const future = container.querySelector("#uml-future-view") as HTMLElement;
        expect(future.querySelector(".uml-future-badge")?.textContent).toBe("Coming soon · Planned for a future version");
        expect(future.querySelector("h3")?.textContent).toBe("Activity Diagram");
        expect(future.querySelector(".uml-future-sub")?.textContent).toContain("Activity Diagram — coming in a future version");
        expect(future.querySelector(".uml-future-en")).toBeNull();
        expect(queryByTestId(container, "future-back")?.textContent).toBe("Back to class diagram");
        await fireEvent.click(byTestId(container, "future-back"));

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

    it("renders the help dialog in English and closes with Esc", async () => {
        const { container } = await mountPanel({ lang: "en_US" });
        await fireEvent.click(container.querySelector("#uml-btn-help") as HTMLElement);
        const dialog = byTestId(container, "help-dialog");
        expect(dialog.querySelector("h4")?.textContent).toBe("Notes & confirmed scope");
        expect(dialog.textContent).toContain("What this panel can do");
        expect(dialog.textContent).toContain("Roadmap (entries reserved)");
        await fireEvent.keyDown(window, { key: "Escape" });
        expect(queryByTestId(container, "help-dialog")).toBeNull();
    });
});
