import { fireEvent, waitFor } from "@testing-library/svelte";
import { describe, expect, it } from "vitest";
import { computeClassLayout } from "@/model/drawio/classLayout";
import { computeUseCaseLayout } from "@/model/drawio/useCaseLayout";
import { createSampleModel, createSampleProjectModel } from "@/model/uml/sample";
import type { Model } from "@/model/uml/types";
import { byTestId, mountPanel, queryByTestId, zhMessages } from "./helpers";

// ---------------------------------------------------------------------------
// 0.13.0 D2 (task #151): A — 加载示例 = incremental merge UI wiring (spec v1.18 §26.2,
// AC-466–481). The merge kernel itself is covered by tests/model/uml/sampleMerge.test.ts;
// these tests check the ModelPanel wiring: confirm copy / button, one undo step, view kept,
// selection cleared, toast counts, repeat merge, existing layout untouched.
// ---------------------------------------------------------------------------

function modelWithUseCaseAndSequence(): Model {
    const model = createSampleProjectModel();
    model.sequence = [
        {
            id: "sd-order",
            name: "下单流程",
            participants: [
                { id: "sp-customer", name: "顾客" },
                { id: "sp-order", name: "订单服务" }
            ],
            messages: [{ id: "sm-1", kind: "sync", fromId: "sp-customer", toId: "sp-order", label: "placeOrder()" }]
        }
    ];
    return model;
}

describe("AC-466–481 — 加载示例 merges into a non-empty project (UI wiring)", () => {
    it("AC-466: empty project + 加载示例 → no confirm, whole project = sample, project name kept, no layout override", async () => {
        const { container, store } = await mountPanel();
        await fireEvent.click(byTestId(container, "empty-sample"));
        expect(queryByTestId(container, "confirm-dialog")).toBeNull();
        const model = store.getState().file.model;
        expect(model.packages.map((p) => p.name)).toEqual(["订单", "商品", "支付"]);
        expect(model.classifiers).toHaveLength(6);
        expect(model.useCase?.actors).toHaveLength(4);
        expect(model.sequence).toHaveLength(1);
        expect(model.sequence![0].name).toBe("下单流程");
        expect(model.layout).toBeUndefined();
        expect(model.useCase?.layout).toBeUndefined();
        expect(byTestId(container, "toast").textContent).toBe(zhMessages.toastSampleLoaded);
    });

    it("AC-468: non-empty project → confirm dialog (merge wording, counts, button 并入示例); cancel = zero changes", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        const before = structuredClone(store.getState().file.model);
        await fireEvent.click(container.querySelector("#uml-btn-sample") as HTMLElement);
        const dialog = byTestId(container, "confirm-dialog");
        expect(dialog.textContent).toContain(zhMessages.sampleConfirmTitle);
        expect(dialog.textContent).toContain("将把示例模型作为新内容并入当前工程");
        expect(dialog.textContent).toContain("不会");
        expect(dialog.textContent).toContain("Ctrl+Z");
        expect(byTestId(dialog, "confirm-ok").textContent).toBe("并入示例");
        await fireEvent.click(byTestId(dialog, "confirm-cancel"));
        expect(queryByTestId(container, "confirm-dialog")).toBeNull();
        expect(store.getState().file.model).toEqual(before);
        expect(byTestId(container, "toast").textContent).toBe("");
    });

    it("AC-469 / AC-470 / AC-472: existing class objects, names and boxes stay; the new block is below existing content", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        const before = structuredClone(store.getState().file.model);
        const beforeLayout = computeClassLayout(before, "zh");
        await fireEvent.click(container.querySelector("#uml-btn-sample") as HTMLElement);
        await fireEvent.click(byTestId(container, "confirm-ok"));
        const after = store.getState().file.model;
        // existing objects keep their ids and names (no rename, no delete)
        for (const pkg of before.packages) {
            expect(after.packages.find((p) => p.id === pkg.id)?.name).toBe(pkg.name);
        }
        for (const cls of before.classifiers) {
            expect(after.classifiers.find((c) => c.id === cls.id)?.name).toBe(cls.name);
        }
        expect(after.packages).toHaveLength(6);
        expect(after.classifiers).toHaveLength(12);
        // layout: existing auto packages keep their world position (shift tolerance); new root packages are below
        const afterLayout = computeClassLayout(after, "zh");
        const oldIds = new Set(before.packages.map((p) => p.id));
        const newPkgs = after.packages.filter((p) => !oldIds.has(p.id));
        const oldBottom = Math.max(...before.packages.map((p) => beforeLayout.pkgBoxes[p.id].y + beforeLayout.pkgBoxes[p.id].h));
        const newTop = Math.min(...newPkgs.map((p) => afterLayout.pkgBoxes[p.id].y));
        expect(newTop).toBeGreaterThan(oldBottom);
        // the new block sits below existing content: new boxes do not overlap old boxes
        const oldBoxes = before.classifiers.map((c) => beforeLayout.boxes[c.id]);
        const newBoxes = after.classifiers.filter((c) => !before.classifiers.some((b) => b.id === c.id)).map((c) => afterLayout.boxes[c.id]);
        for (const nb of newBoxes) {
            for (const ob of oldBoxes) {
                const overlap = nb.x < ob.x + ob.w && nb.x + nb.w > ob.x && nb.y < ob.y + ob.h && nb.y + nb.h > ob.y;
                expect(overlap).toBe(false);
            }
        }
    });

    it("AC-471 / AC-475: existing use case boxes stay (pinned); sequence diagrams append at the end", async () => {
        const model = modelWithUseCaseAndSequence();
        const before = structuredClone(model);
        const beforeUc = computeUseCaseLayout(before.useCase);
        const { container, store } = await mountPanel({ model });
        await fireEvent.click(container.querySelector("#uml-btn-sample") as HTMLElement);
        await fireEvent.click(byTestId(container, "confirm-ok"));
        const after = store.getState().file.model;
        const afterUc = computeUseCaseLayout(after.useCase);
        for (const actor of before.useCase!.actors) {
            const b = beforeUc.actorBoxes[actor.id];
            const a = afterUc.actorBoxes[actor.id];
            const shift = { x: afterUc.shift.x - beforeUc.shift.x, y: afterUc.shift.y - beforeUc.shift.y };
            expect(a.x).toBeCloseTo(b.x + shift.x, 0);
            expect(a.y).toBeCloseTo(b.y + shift.y, 0);
        }
        expect(after.useCase!.actors).toHaveLength(8);
        // sequence: existing diagram first (unchanged), sample appended
        expect(after.sequence).toHaveLength(2);
        expect(after.sequence![0]).toEqual(before.sequence![0]);
        expect(after.sequence![1].name).toBe("下单流程 2");
    });

    it("AC-476 / AC-477: loading again appends another copy; one undo goes back to the pre-merge state", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        const before = structuredClone(store.getState().file.model);
        await fireEvent.click(container.querySelector("#uml-btn-sample") as HTMLElement);
        await fireEvent.click(byTestId(container, "confirm-ok"));
        const once = structuredClone(store.getState().file.model);
        await fireEvent.click(container.querySelector("#uml-btn-sample") as HTMLElement);
        await fireEvent.click(byTestId(container, "confirm-ok"));
        const twice = store.getState().file.model;
        expect(twice.packages.map((p) => p.name)).toEqual(["订单", "商品", "支付", "订单 2", "商品 2", "支付 2", "订单 3", "商品 3", "支付 3"]);
        expect(twice.sequence).toHaveLength(2);
        // undo #1 → back to after first merge; undo #2 → back to the pre-merge model
        expect(store.undo()).toBe(true);
        expect(store.getState().file.model).toEqual(once);
        expect(store.undo()).toBe(true);
        expect(store.getState().file.model).toEqual(before);
    });

    it("AC-478: merge keeps the current tab and zoom, clears the selection and toasts the counts", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        // select a class (selection must be cleared), stay on the class tab and zoom to 125%
        await fireEvent.click(container.querySelector('[data-sel="classifier:n-order"]') as HTMLElement);
        await waitFor(() => expect(container.querySelector("#uml-form .uml-pill")?.textContent).toBe("类"));
        await fireEvent.click(container.querySelector("#uml-zoom-in") as HTMLButtonElement);
        await waitFor(() => expect(byTestId(container, "zoom-pct").textContent).toBe("125%"));
        await fireEvent.click(container.querySelector("#uml-btn-sample") as HTMLElement);
        await fireEvent.click(byTestId(container, "confirm-ok"));
        // tab and zoom kept, selection cleared (model info form)
        expect(byTestId(container, "view-tab-class").getAttribute("aria-selected")).toBe("true");
        expect(byTestId(container, "zoom-pct").textContent).toBe("125%");
        expect(container.querySelector("#uml-form .uml-pill")).toBeNull();
        // toast carries the increment counts
        expect(byTestId(container, "toast").textContent).toBe("已并入示例（新增 3 个限界上下文、6 个类 / 接口、5 条关系、13 个用例图元素、1 张时序图；已有图形未改动）");
        // the class-only project had no use case diagram → the sample's 4 actors are added as-is
        expect(store.getState().file.model.useCase?.actors).toHaveLength(4);
    });

    it("AC-478 / AC-500o (F2): English UI merge toast keeps the comma before the last clause (`use case elements, 1 sequence diagrams added`)", async () => {
        const { container } = await mountPanel({ model: createSampleModel(), lang: "en_US" });
        await fireEvent.click(container.querySelector("#uml-btn-sample") as HTMLElement);
        await fireEvent.click(byTestId(container, "confirm-ok"));
        expect(byTestId(container, "toast").textContent).toBe(
            "Sample merged (3 bounded contexts, 6 classes / interfaces, 5 relations, 13 use case elements, 1 sequence diagrams added; existing shapes untouched)"
        );
    });

    it("AC-480 / AC-481: existing manual layout overrides survive the merge; 重置布局 stays available", async () => {
        const model = createSampleModel();
        // a manual override on an existing root package (world coordinates of its top-left)
        const manual = { x: 120, y: 80 };
        model.layout = { packages: { "pkg-order": manual } };
        const { container, store } = await mountPanel({ model });
        const before = structuredClone(store.getState().file.model);
        await fireEvent.click(container.querySelector("#uml-btn-sample") as HTMLElement);
        await fireEvent.click(byTestId(container, "confirm-ok"));
        const after = store.getState().file.model;
        // AC-480: the existing override is preserved verbatim (same object values as before the merge)
        expect(after.layout?.packages?.["pkg-order"]).toEqual(before.layout!.packages!["pkg-order"]);
        // new root packages got overrides of their own
        expect(Object.keys(after.layout?.packages ?? {}).length).toBeGreaterThan(1);
        const reset = container.querySelector("#uml-reset-layout") as HTMLButtonElement;
        expect(reset.disabled).toBe(false);
    });

    it("AC-467: empty class diagram but non-empty use case / sequence → class sample added without layout override; existing sequence kept", async () => {
        const model: Model = {
            name: "混合",
            packages: [],
            classifiers: [],
            relations: [],
            useCase: createSampleProjectModel().useCase,
            sequence: [
                {
                    id: "sd-mine",
                    name: "我的图",
                    participants: [{ id: "sp-a", name: "A" }, { id: "sp-b", name: "B" }],
                    messages: [{ id: "sm-1", kind: "sync", fromId: "sp-a", toId: "sp-b", label: "hi" }]
                }
            ]
        };
        const { container, store } = await mountPanel({ model });
        await fireEvent.click(container.querySelector("#uml-btn-sample") as HTMLElement);
        await fireEvent.click(byTestId(container, "confirm-ok"));
        const after = store.getState().file.model;
        expect(after.packages).toHaveLength(3);
        expect(after.classifiers).toHaveLength(6);
        // class diagram was empty → no class layout override written
        expect(after.layout?.packages ?? {}).toBeDefined();
        expect(Object.keys(after.layout?.packages ?? {})).toHaveLength(0);
        expect(after.sequence).toHaveLength(2);
        expect(after.sequence![0].name).toBe("我的图");
        expect(after.sequence![1].name).toBe("下单流程");
        // use case had content → new actors appended with suffixes
        expect(after.useCase!.actors.map((a) => a.name)).toEqual(["顾客", "VIP 顾客", "支付网关", "管理员", "顾客 2", "VIP 顾客 2", "支付网关 2", "管理员 2"]);
    });
});
