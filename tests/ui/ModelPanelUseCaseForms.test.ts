import { fireEvent, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computeUseCaseLayout } from "@/model/drawio/useCaseLayout";
import { createSampleModel, createSampleProjectModel } from "@/model/uml/sample";
import type { Model } from "@/model/uml/types";
import { duplicateUseCase } from "@/model/uml/useCaseOperations";
import { byTestId, enMessages, mountPanel, queryByTestId, zhMessages } from "./helpers";

let clock = 1000;
const originalElementFromPoint = document.elementFromPoint;

beforeEach(() => {
    clock = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const doc = document as Document & { elementFromPoint?: (x: number, y: number) => Element | null };
    if (typeof doc.elementFromPoint !== "function") {
        Object.defineProperty(document, "elementFromPoint", { value: () => null, configurable: true, writable: true });
    }
    document.elementFromPoint = () => null;
});

afterEach(() => {
    vi.restoreAllMocks();
    document.elementFromPoint = originalElementFromPoint;
});

function mockSvgRect(svg: SVGSVGElement, width: number, height: number): void {
    vi.spyOn(svg, "getBoundingClientRect").mockImplementation(
        () =>
            ({
                left: 0,
                top: 0,
                width,
                height,
                right: width,
                bottom: height,
                x: 0,
                y: 0,
                toJSON: () => ({})
            }) as DOMRect
    );
}

async function mountUc(model: Model = createSampleProjectModel(), options: { lang?: "zh_CN" | "en_US" } = {}) {
    const mounted = await mountPanel({ model, debounceMs: 5, lang: options.lang });
    await fireEvent.click(byTestId(mounted.container, "view-tab-usecase"));
    await waitFor(() => expect(mounted.container.querySelector(".uml-uc-diagram")).not.toBeNull());
    const svg = mounted.container.querySelector(".uml-uc-diagram") as SVGSVGElement;
    const uc = model.useCase ?? { actors: [], boundaries: [], useCases: [], relations: [] };
    const layout = computeUseCaseLayout(uc);
    mockSvgRect(svg, layout.width, layout.height);
    return { ...mounted, svg, layout };
}

function formEl(container: HTMLElement): HTMLElement {
    return container.querySelector("#uml-form") as HTMLElement;
}

function formTitle(container: HTMLElement): string {
    return container.querySelector('#uml-form [data-testid="form-title"]')?.textContent ?? "";
}

function formPill(container: HTMLElement): string {
    return container.querySelector("#uml-form .uml-pill")?.textContent ?? "";
}

function nameInput(container: HTMLElement): HTMLInputElement {
    return container.querySelector('#uml-form input[data-bind="uc.name"]') as HTMLInputElement;
}

function toastOf(container: HTMLElement): string {
    return byTestId(container, "toast").textContent ?? "";
}

async function selectRow(container: HTMLElement, key: string): Promise<void> {
    const row = container.querySelector(`.uml-tree [data-uc-sel="${key}"]`) as HTMLElement;
    if (!row) {
        throw new Error(`missing tree row ${key}`);
    }
    await fireEvent.click(row);
}

async function press(target: Element, clientX: number, clientY: number): Promise<void> {
    await fireEvent.pointerDown(target, { button: 0, clientX, clientY });
    await fireEvent.pointerUp(window, { clientX, clientY });
}

async function dblClick(target: Element, clientX: number, clientY: number, gap = 120): Promise<void> {
    clock += 10000;
    await press(target, clientX, clientY);
    clock += gap;
    await press(target, clientX, clientY);
    clock += 10000;
}

// ---------------------------------------------------------------------------
// AC-267 / AC-272: use case model info (nothing selected)
// ---------------------------------------------------------------------------

describe("use case right panel — model info (AC-267 / AC-272)", () => {
    it("shows the hint, project name input, stats, sample / clear buttons and the current-view hint (no D2 placeholder left)", async () => {
        const { container, store } = await mountUc();
        expect(queryByTestId(container, "uc-form-placeholder")).toBeNull();
        const form = formEl(container);
        expect(form.textContent).toContain("在左侧或预览里选中一个参与者 / 用例 / 系统边界 / 关系，即可编辑它的属性。");
        const modelName = form.querySelector('input[data-bind="model.name"]') as HTMLInputElement;
        expect(modelName).not.toBeNull();
        expect(modelName.value).toBe(store.getState().file.model.name);
        expect(modelName.getAttribute("maxlength")).toBe("60");
        expect(byTestId(container, "model-info-stats").textContent).toBe("4 个参与者 · 8 个用例 · 1 个系统边界 · 10 条关系");
        const sampleBtn = form.querySelector('[data-act="sample"]') as HTMLButtonElement;
        const clearBtn = form.querySelector('[data-act="clear-model"]') as HTMLButtonElement;
        expect(sampleBtn.textContent).toBe("加载示例模型");
        expect(clearBtn.textContent).toBe("清空模型");
        expect(form.textContent).toContain("当前正在编辑「用例图」视图；类图内容请切到顶栏「类图」查看。");
        // nothing is red before editing
        const mErr = form.querySelector('[data-testid="model-name-error"]') as HTMLElement;
        expect(mErr.hidden).toBe(true);
        expect(mErr.getAttribute("role")).toBe("alert");
    });

    it("project name stays in sync with the top bar in both directions; an empty name shows the red bar with aria-invalid", async () => {
        const { container, store } = await mountUc();
        const top = container.querySelector("#uml-model-name") as HTMLInputElement;
        const formName = () => formEl(container).querySelector('input[data-bind="model.name"]') as HTMLInputElement;
        expect(top.value).toBe(formName().value);
        // right panel → top bar + store
        await fireEvent.input(formName(), { target: { value: "走查VIEW工程" } });
        await waitFor(() => expect(store.getState().file.model.name).toBe("走查VIEW工程"));
        expect(top.value).toBe("走查VIEW工程");
        // top bar → right panel
        await fireEvent.input(top, { target: { value: "走查VIEW工程2" } });
        await waitFor(() => expect(formName().value).toBe("走查VIEW工程2"));
        // empty → red bar visible + aria-invalid=true; valid restores
        await fireEvent.input(formName(), { target: { value: "   " } });
        await waitFor(() => {
            const err = formEl(container).querySelector('[data-testid="model-name-error"]') as HTMLElement;
            expect(err.hidden).toBe(false);
            expect(err.textContent).toBe("工程名称不能为空");
            expect(formName().getAttribute("aria-invalid")).toBe("true");
        });
        await fireEvent.input(formName(), { target: { value: "新工程名" } });
        await waitFor(() => {
            const err = formEl(container).querySelector('[data-testid="model-name-error"]') as HTMLElement;
            expect(err.hidden).toBe(true);
            expect(formName().getAttribute("aria-invalid")).not.toBe("true");
        });
    });

    it("class view model info is unchanged (old wording + class stats) when switching back", async () => {
        const { container } = await mountUc();
        await fireEvent.click(byTestId(container, "view-tab-class"));
        await waitFor(() => expect(byTestId(container, "view-tab-class").getAttribute("aria-selected")).toBe("true"));
        const form = formEl(container);
        expect(form.textContent).toContain("选中一个限界上下文 / 类 / 接口 / 关系");
        expect(byTestId(container, "model-info-stats").textContent).toBe("3 个限界上下文 · 5 个类 · 1 个接口 · 5 条关系");
    });
});

// ---------------------------------------------------------------------------
// AC-268: actor form
// ---------------------------------------------------------------------------

describe("use case actor form (AC-268 / AC-272)", () => {
    it("renders pill / word / title / name input / relation chips and clicking a chip opens the relation form", async () => {
        const { container, } = await mountUc();
        await selectRow(container, "actor:ac-customer");
        await waitFor(() => expect(formTitle(container)).toBe("顾客"));
        expect(formPill(container)).toBe("参与者");
        expect(formEl(container).querySelector(".uml-fkind")?.textContent).toContain("actor");
        const input = nameInput(container);
        expect(input.value).toBe("顾客");
        expect(input.getAttribute("maxlength")).toBe("40");
        expect(input.getAttribute("placeholder")).toBe("如：顾客");
        const chips = Array.from(formEl(container).querySelectorAll("[data-rel-chip]"));
        expect(chips).toHaveLength(5);
        const texts = chips.map((chip) => (chip.textContent ?? "").replace(/\s+/g, " ").trim());
        expect(texts).toContain("泛化 ← VIP 顾客");
        expect(texts).toContain("关联 → 浏览商品");
        expect(texts).toContain("关联 → 下单");
        // clicking a chip selects that relation → relation form
        await fireEvent.click(formEl(container).querySelector('[data-rel-chip="ur-c-browse"]') as HTMLElement);
        await waitFor(() => expect(formPill(container)).toBe("关系"));
        expect(formTitle(container)).toBe("顾客 ── 浏览商品");
    });

    it("name input writes through on every keystroke; empty name shows a role=alert red bar + aria-invalid and placeholder names in tree / canvas", async () => {
        const { container, store } = await mountUc();
        await selectRow(container, "actor:ac-customer");
        await waitFor(() => expect(formTitle(container)).toBe("顾客"));
        const input = nameInput(container);
        await fireEvent.input(input, { target: { value: "普通顾客" } });
        await waitFor(() => expect(store.getState().file.model.useCase!.actors[0].name).toBe("普通顾客"));
        expect(formTitle(container)).toBe("普通顾客");
        expect(container.querySelector('[data-uc-sel="actor:ac-customer"] .uml-t-name')?.textContent).toBe("普通顾客");
        expect(container.querySelector('[data-uc-actor="ac-customer"]')?.textContent).toContain("普通顾客");
        // empty → red bar + aria-invalid, tree / canvas fall back to 未命名参与者
        await fireEvent.input(input, { target: { value: "   " } });
        await waitFor(() => {
            const err = formEl(container).querySelector('[data-testid="name-error"]') as HTMLElement;
            expect(err.hidden).toBe(false);
            expect(err.getAttribute("role")).toBe("alert");
            expect(err.textContent).toBe("名称不能为空");
            expect(input.getAttribute("aria-invalid")).toBe("true");
        });
        expect(formTitle(container)).toBe("未命名参与者");
        expect(container.querySelector('[data-uc-sel="actor:ac-customer"] .uml-t-name')?.textContent).toBe("未命名参与者");
        expect(container.querySelector('[data-uc-actor="ac-customer"]')?.textContent).toContain("未命名参与者");
        // valid → hidden + cleared
        await fireEvent.input(input, { target: { value: "系统管理员" } });
        await waitFor(() => {
            const err = formEl(container).querySelector('[data-testid="name-error"]') as HTMLElement;
            expect(err.hidden).toBe(true);
            expect(input.getAttribute("aria-invalid")).not.toBe("true");
        });
        expect(store.getState().file.model.useCase!.actors[0].name).toBe("系统管理员");
    });

    it("duplicate inserts「X 副本」right after the original, selects it and toasts 已复制; blank-name copy uses 未命名", async () => {
        const { container, store } = await mountUc();
        await selectRow(container, "actor:ac-customer");
        await waitFor(() => expect(formTitle(container)).toBe("顾客"));
        await fireEvent.click(formEl(container).querySelector('[data-act="uc-dup-actor"]') as HTMLElement);
        await waitFor(() => expect(store.getState().file.model.useCase!.actors).toHaveLength(5));
        const actors = store.getState().file.model.useCase!.actors;
        expect(actors[1].name).toBe("顾客 副本");
        expect(actors[1].id).not.toBe("ac-customer");
        expect(formTitle(container)).toBe("顾客 副本");
        expect(container.querySelector(`.uml-tree [data-uc-sel="actor:${actors[1].id}"]`)?.classList.contains("on")).toBe(true);
        expect(toastOf(container)).toBe("已复制");
        // blank-name actor: copy name = 「未命名 副本」 (truncated to 40)
        await fireEvent.input(nameInput(container), { target: { value: "  " } });
        await fireEvent.click(formEl(container).querySelector('[data-act="uc-dup-actor"]') as HTMLElement);
        await waitFor(() => expect(store.getState().file.model.useCase!.actors).toHaveLength(6));
        expect(store.getState().file.model.useCase!.actors[2].name).toBe("未命名 副本");
        expect(formTitle(container)).toBe("未命名 副本");
    });

    it("delete button opens the same confirmation as Delete and cascades relations on confirm", async () => {
        const { container, store } = await mountUc();
        await selectRow(container, "actor:ac-customer");
        await waitFor(() => expect(formTitle(container)).toBe("顾客"));
        await fireEvent.click(formEl(container).querySelector('[data-act="uc-del-actor"]') as HTMLElement);
        await waitFor(() => expect(queryByTestId(container, "confirm-dialog")).not.toBeNull());
        const dialog = byTestId(container, "confirm-dialog");
        expect(dialog.textContent).toContain("删除参与者「顾客」？");
        expect(dialog.textContent).toContain("与它相连的 5 条关系将一并删除。");
        await fireEvent.click(byTestId(container, "confirm-ok"));
        await waitFor(() => expect(store.getState().file.model.useCase!.actors).toHaveLength(3));
        expect(store.getState().file.model.useCase!.relations).toHaveLength(5);
        expect(toastOf(container)).toBe("已删除参与者");
        expect(formEl(container).textContent).toContain("在左侧或预览里选中一个参与者 / 用例 / 系统边界 / 关系，即可编辑它的属性。");
    });
});

// ---------------------------------------------------------------------------
// AC-269: use case form
// ---------------------------------------------------------------------------

describe("use case node form (AC-269)", () => {
    it("renders pill / word / title / boundary select and chips (关联 / 扩展 / 包含)", async () => {
        const { container } = await mountUc();
        await selectRow(container, "usecase:uc-order");
        await waitFor(() => expect(formTitle(container)).toBe("下单"));
        expect(formPill(container)).toBe("用例");
        expect(formEl(container).querySelector(".uml-fkind")?.textContent).toContain("use case");
        const sel = formEl(container).querySelector('select[data-bind-change="uc.boundaryId"]') as HTMLSelectElement;
        expect(sel).not.toBeNull();
        expect(sel.value).toBe("sb-shop");
        expect(Array.from(sel.options).map((o) => o.textContent)).toEqual(["（未归属）", "电商订单系统"]);
        const chips = Array.from(formEl(container).querySelectorAll("[data-rel-chip]")).map((chip) => (chip.textContent ?? "").replace(/\s+/g, " ").trim());
        expect(chips).toHaveLength(3);
        expect(chips).toContain("包含 → 计算运费");
        expect(chips).toContain("扩展 ← 取消订单");
        expect(chips).toContain("关联 ← 顾客");
    });

    it("changing 所属系统边界 moves the use case to unassigned and back, updating model, tree and layout live", async () => {
        const { container, store } = await mountUc();
        await selectRow(container, "usecase:uc-order");
        await waitFor(() => expect(formTitle(container)).toBe("下单"));
        const sel = formEl(container).querySelector('select[data-bind-change="uc.boundaryId"]') as HTMLSelectElement;
        const before = computeUseCaseLayout(store.getState().file.model.useCase!).boundaryBoxes["sb-shop"];
        await fireEvent.change(sel, { target: { value: "" } });
        await waitFor(() => expect(store.getState().file.model.useCase!.useCases.find((u) => u.id === "uc-order")?.boundaryId).toBeNull());
        const group = container.querySelector('[data-tree-group="ucgroup:unassigned"]') as HTMLElement;
        expect(group).not.toBeNull();
        expect(group.getAttribute("aria-expanded")).toBe("true");
        const movedRow = container.querySelector('[data-uc-sel="usecase:uc-order"]') as HTMLElement;
        expect(movedRow).not.toBeNull();
        // the unassigned group row precedes its member rows (group is the last section of the use case branch)
        expect(group.compareDocumentPosition(movedRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(formTitle(container)).toBe("下单");
        expect((formEl(container).querySelector('select[data-bind-change="uc.boundaryId"]') as HTMLSelectElement).value).toBe("");
        const mid = computeUseCaseLayout(store.getState().file.model.useCase!);
        expect(mid.boundaryBoxes["sb-shop"].h).toBeLessThanOrEqual(before.h);
        const box = mid.ucBoxes["uc-order"];
        const bbox = mid.boundaryBoxes["sb-shop"];
        const inside = box.x >= bbox.x && box.y >= bbox.y && box.x + box.w <= bbox.x + bbox.w && box.y + box.h <= bbox.y + bbox.h;
        expect(inside).toBe(false);
        // back into the boundary
        await fireEvent.change(sel, { target: { value: "sb-shop" } });
        await waitFor(() => expect(store.getState().file.model.useCase!.useCases.find((u) => u.id === "uc-order")?.boundaryId).toBe("sb-shop"));
        expect(container.querySelector('[data-tree-group="ucgroup:unassigned"]')).toBeNull();
        const after = computeUseCaseLayout(store.getState().file.model.useCase!).boundaryBoxes["sb-shop"];
        expect(Math.abs(after.h - before.h)).toBeLessThanOrEqual(0.5);
    });

    it("duplicate and delete buttons work for a use case (副本 keeps boundary and is inserted after the original)", async () => {
        const { container, store } = await mountUc();
        await selectRow(container, "usecase:uc-order");
        await waitFor(() => expect(formTitle(container)).toBe("下单"));
        await fireEvent.click(formEl(container).querySelector('[data-act="uc-dup-usecase"]') as HTMLElement);
        await waitFor(() => expect(store.getState().file.model.useCase!.useCases).toHaveLength(9));
        const list = store.getState().file.model.useCase!.useCases;
        expect(list[2].name).toBe("下单 副本");
        expect(list[2].boundaryId).toBe("sb-shop");
        expect(formTitle(container)).toBe("下单 副本");
        expect(toastOf(container)).toBe("已复制");
        await fireEvent.click(formEl(container).querySelector('[data-act="uc-del-usecase"]') as HTMLElement);
        await waitFor(() => expect(queryByTestId(container, "confirm-dialog")).not.toBeNull());
        expect(byTestId(container, "confirm-dialog").textContent).toContain("删除用例「下单 副本」？");
        await fireEvent.click(byTestId(container, "confirm-ok"));
        await waitFor(() => expect(store.getState().file.model.useCase!.useCases).toHaveLength(8));
        expect(toastOf(container)).toBe("已删除用例");
    });
});

// ---------------------------------------------------------------------------
// AC-270: system boundary form
// ---------------------------------------------------------------------------

describe("use case system boundary form (AC-270)", () => {
    it("renders pill / word / title / stats / 在此边界中新建 + ＋ 用例; the button creates a use case inside the boundary and focuses the name", async () => {
        const { container, store } = await mountUc();
        await selectRow(container, "boundary:sb-shop");
        await waitFor(() => expect(formTitle(container)).toBe("电商订单系统"));
        expect(formPill(container)).toBe("系统边界");
        expect(formEl(container).querySelector(".uml-fkind")?.textContent).toContain("boundary");
        expect(formEl(container).textContent).toContain("包含 8 个用例；可拖动标题带或框内空白移动，选中后拖 8 个方向手柄改大小（下限 = 自动定界尺寸）");
        expect(formEl(container).textContent).toContain("在此边界中新建");
        const addBtn = formEl(container).querySelector('[data-act="uc-add-usecase-here"]') as HTMLButtonElement;
        expect(addBtn.textContent).toBe("＋ 用例");
        await fireEvent.click(addBtn);
        await waitFor(() => expect(store.getState().file.model.useCase!.useCases).toHaveLength(9));
        const created = store.getState().file.model.useCase!.useCases[8];
        expect(created.name).toBe("新用例");
        expect(created.boundaryId).toBe("sb-shop");
        expect(toastOf(container)).toBe("已在「电商订单系统」边界中新建用例");
        expect(formTitle(container)).toBe("新用例");
        await waitFor(() => expect(document.activeElement).toBe(nameInput(container)));
        await fireEvent.input(nameInput(container), { target: { value: "导出报表" } });
        await waitFor(() => expect(store.getState().file.model.useCase!.useCases[8].name).toBe("导出报表"));
    });

    it("a long boundary name widens the boundary live (no truncation) and grows / restores the layout width", async () => {
        const { container, store } = await mountUc();
        await selectRow(container, "boundary:sb-shop");
        await waitFor(() => expect(formTitle(container)).toBe("电商订单系统"));
        const before = computeUseCaseLayout(store.getState().file.model.useCase!).boundaryBoxes["sb-shop"].w;
        const longName = "电商订单与支付履约系统（超长标题测试名称一二三四五六）";
        await fireEvent.input(nameInput(container), { target: { value: longName } });
        await waitFor(() => expect(store.getState().file.model.useCase!.boundaries[0].name).toBe(longName));
        const after = computeUseCaseLayout(store.getState().file.model.useCase!).boundaryBoxes["sb-shop"].w;
        expect(after).toBeGreaterThan(before);
        expect(container.querySelector('[data-uc-boundary="sb-shop"] .uml-uc-bnd-name')?.textContent).toBe(longName);
        expect(formTitle(container)).toBe(longName);
        await fireEvent.input(nameInput(container), { target: { value: "电商订单系统" } });
        await waitFor(() => expect(computeUseCaseLayout(store.getState().file.model.useCase!).boundaryBoxes["sb-shop"].w).toBeCloseTo(before, 1));
    });

    it("delete boundary button opens the confirmation and keeps its use cases as unassigned", async () => {
        const { container, store } = await mountUc();
        await selectRow(container, "boundary:sb-shop");
        await waitFor(() => expect(formTitle(container)).toBe("电商订单系统"));
        await fireEvent.click(formEl(container).querySelector('[data-act="uc-del-boundary"]') as HTMLElement);
        await waitFor(() => expect(queryByTestId(container, "confirm-dialog")).not.toBeNull());
        const dialog = byTestId(container, "confirm-dialog");
        expect(dialog.textContent).toContain("删除系统边界「电商订单系统」？");
        expect(dialog.textContent).toContain("边界内的 8 个用例不会删除，将变为未归属。");
        await fireEvent.click(byTestId(container, "confirm-ok"));
        await waitFor(() => expect(store.getState().file.model.useCase!.boundaries).toHaveLength(0));
        expect(store.getState().file.model.useCase!.useCases.every((u) => u.boundaryId === null)).toBe(true);
        expect(toastOf(container)).toBe("已删除系统边界");
    });
});

// ---------------------------------------------------------------------------
// AC-271: relation form
// ---------------------------------------------------------------------------

async function openRelation(container: HTMLElement, ownerKey: string, relationId: string): Promise<void> {
    await selectRow(container, ownerKey);
    await waitFor(() => expect(formEl(container).querySelector(`[data-rel-chip="${relationId}"]`)).not.toBeNull());
    await fireEvent.click(formEl(container).querySelector(`[data-rel-chip="${relationId}"]`) as HTMLElement);
    await waitFor(() => expect(formEl(container).querySelector('select[data-bind-change="uc.kind"]')).not.toBeNull());
}

describe("use case relation form (AC-271)", () => {
    it("association: pill 关系 + short name + title with ──, kind select (1 legal kind), endpoints, label input and description", async () => {
        const { container, store } = await mountUc();
        await openRelation(container, "actor:ac-customer", "ur-c-browse");
        expect(formEl(container).querySelector(".uml-fkind")?.textContent?.replace(/\s+/g, " ").trim()).toBe("关系 关联");
        expect(formTitle(container)).toBe("顾客 ── 浏览商品");
        const kindSel = formEl(container).querySelector('select[data-bind-change="uc.kind"]') as HTMLSelectElement;
        expect(kindSel.value).toBe("ASSOCIATION");
        expect(Array.from(kindSel.options).map((o) => o.value)).toEqual(["ASSOCIATION"]);
        expect(kindSel.options[0].textContent).toBe("关联 — 实线");
        const fromSel = formEl(container).querySelector('select[data-bind-change="uc.from"]') as HTMLSelectElement;
        const toSel = formEl(container).querySelector('select[data-bind-change="uc.to"]') as HTMLSelectElement;
        expect(fromSel.value).toBe("ac-customer");
        expect(toSel.value).toBe("uc-browse");
        expect(Array.from(fromSel.options)).toHaveLength(12); // 4 actors + 8 use cases
        expect(Array.from(toSel.options).map((o) => o.textContent)).toContain("参与者 · 顾客");
        expect(Array.from(toSel.options).map((o) => o.textContent)).toContain("用例 · 下单");
        const label = formEl(container).querySelector('input[data-bind="uc.label"]') as HTMLInputElement;
        expect(label).not.toBeNull();
        expect(label.value).toBe("");
        expect(label.getAttribute("maxlength")).toBe("40");
        expect(byTestId(container, "rel-desc").textContent).toBe(zhMessages["ucRelDesc.ASSOCIATION"]);
        expect(formEl(container).querySelector(".uml-fhint")?.textContent).toContain("双击用例到用例的连线可快速切换类型");
        // label writes through live
        await fireEvent.input(label, { target: { value: "下单" } });
        await waitFor(() => expect(store.getState().file.model.useCase!.relations.find((r) => r.id === "ur-c-browse")?.label).toBe("下单"));
    });

    it("include / extend: 3 kind options, dashed glyph in the title, fixed stereo note and no label input", async () => {
        const { container } = await mountUc();
        await openRelation(container, "usecase:uc-order", "ur-order-ship");
        expect(formEl(container).querySelector(".uml-fkind")?.textContent?.replace(/\s+/g, " ").trim()).toBe("关系 包含");
        expect(formTitle(container)).toBe("下单 - - ▷ 计算运费");
        const kindSel = formEl(container).querySelector('select[data-bind-change="uc.kind"]') as HTMLSelectElement;
        expect(kindSel.value).toBe("INCLUDE");
        expect(Array.from(kindSel.options).map((o) => o.value).sort()).toEqual(["EXTEND", "GENERALIZATION", "INCLUDE"]);
        expect(Array.from(kindSel.options).map((o) => o.textContent)).toContain("包含 — 虚线 + 开放箭头（«include»）");
        expect(formEl(container).querySelector('input[data-bind="uc.label"]')).toBeNull();
        expect(byTestId(container, "rel-desc").textContent).toBe(zhMessages["ucRelDesc.INCLUDE"]);
        expect(formEl(container).textContent).toContain("中点固定标注 «include»（不可改）");
    });

    it("generalization: only kind option, ──▷ glyph and 泛化关系不显示标签", async () => {
        const { container } = await mountUc();
        await openRelation(container, "actor:ac-customer", "ur-vip-gen");
        expect(formEl(container).querySelector(".uml-fkind")?.textContent?.replace(/\s+/g, " ").trim()).toBe("关系 泛化");
        expect(formTitle(container)).toBe("VIP 顾客 ──▷ 顾客");
        const kindSel = formEl(container).querySelector('select[data-bind-change="uc.kind"]') as HTMLSelectElement;
        expect(Array.from(kindSel.options).map((o) => o.value)).toEqual(["GENERALIZATION"]);
        expect(kindSel.options[0].textContent).toBe("泛化 — 实线 + 空心三角");
        expect(formEl(container).querySelector('input[data-bind="uc.label"]')).toBeNull();
        expect(formEl(container).textContent).toContain("泛化关系不显示标签");
        expect(byTestId(container, "rel-desc").textContent).toBe(zhMessages["ucRelDesc.GENERALIZATION"]);
    });

    it("changing the kind switches live (title / note / description follow) and a duplicate target is rejected with toast + revert", async () => {
        const model = createSampleProjectModel();
        model.useCase!.relations.push({ id: "ur-dup-ext", kind: "EXTEND", fromId: "uc-order", toId: "uc-ship", label: "" });
        const { container, store } = await mountUc(model);
        await openRelation(container, "usecase:uc-order", "ur-order-ship");
        const kindSel = () => formEl(container).querySelector('select[data-bind-change="uc.kind"]') as HTMLSelectElement;
        // duplicate EXTEND → rejected
        await fireEvent.change(kindSel(), { target: { value: "EXTEND" } });
        await waitFor(() => expect(toastOf(container)).toBe("不能改为该类型：已存在相同的「扩展」关系（下单 → 计算运费）"));
        expect(store.getState().file.model.useCase!.relations.find((r) => r.id === "ur-order-ship")?.kind).toBe("INCLUDE");
        expect(kindSel().value).toBe("INCLUDE");
        expect(formTitle(container)).toBe("下单 - - ▷ 计算运费");
        // duplicate remove → GENERALIZATION works (no existing 下单 → 计算运费 generalization)
        await fireEvent.change(kindSel(), { target: { value: "GENERALIZATION" } });
        await waitFor(() => expect(store.getState().file.model.useCase!.relations.find((r) => r.id === "ur-order-ship")?.kind).toBe("GENERALIZATION"));
        expect(kindSel().value).toBe("GENERALIZATION");
        expect(formTitle(container)).toBe("下单 ──▷ 计算运费");
        expect(byTestId(container, "rel-desc").textContent).toBe(zhMessages["ucRelDesc.GENERALIZATION"]);
        expect(formEl(container).querySelector('input[data-bind="uc.label"]')).toBeNull();
        expect(formEl(container).textContent).toContain("泛化关系不显示标签");
        // EXTEND success once the conflicting relation is gone → fixed «extend» note
        store.update((m) => {
            m.useCase!.relations = m.useCase!.relations.filter((r) => r.id !== "ur-dup-ext");
        });
        await fireEvent.change(kindSel(), { target: { value: "EXTEND" } });
        await waitFor(() => expect(store.getState().file.model.useCase!.relations.find((r) => r.id === "ur-order-ship")?.kind).toBe("EXTEND"));
        expect(formTitle(container)).toBe("下单 - - ▷ 计算运费");
        expect(formEl(container).textContent).toContain("中点固定标注 «extend»（不可改）");
        expect(byTestId(container, "rel-desc").textContent).toBe(zhMessages["ucRelDesc.EXTEND"]);
    });

    it("endpoint dropdowns: same element / no legal kind / duplicate are rejected and reverted; an illegal current kind auto-switches with a toast", async () => {
        const { container, store } = await mountUc();
        // duplicate: ur-c-order 顾客 → 下单; move 终点 to 浏览商品 → duplicate of ur-c-browse
        await openRelation(container, "actor:ac-customer", "ur-c-order");
        const toSel = () => formEl(container).querySelector('select[data-bind-change="uc.to"]') as HTMLSelectElement;
        await fireEvent.change(toSel(), { target: { value: "uc-browse" } });
        await waitFor(() => expect(toastOf(container)).toBe("无法修改：已存在相同的「关联」关系（顾客 → 浏览商品）"));
        expect(store.getState().file.model.useCase!.relations.find((r) => r.id === "ur-c-order")).toMatchObject({ fromId: "ac-customer", toId: "uc-order", kind: "ASSOCIATION" });
        expect(toSel().value).toBe("uc-order");
        // same element: 终点 = 顾客
        await fireEvent.change(toSel(), { target: { value: "ac-customer" } });
        await waitFor(() => expect(toastOf(container)).toBe("关系的起点和终点不能是同一个元素"));
        expect(toSel().value).toBe("uc-order");
        // auto-switch: 终点 → VIP 顾客 (actor) ⇒ actor → actor ⇒ GENERALIZATION
        await fireEvent.change(toSel(), { target: { value: "ac-vip" } });
        await waitFor(() => expect(store.getState().file.model.useCase!.relations.find((r) => r.id === "ur-c-order")).toMatchObject({ fromId: "ac-customer", toId: "ac-vip", kind: "GENERALIZATION" }));
        expect(toastOf(container)).toBe("该组合下已自动切换为「泛化」");
        expect(formTitle(container)).toBe("顾客 ──▷ VIP 顾客");
        const kindSel = formEl(container).querySelector('select[data-bind-change="uc.kind"]') as HTMLSelectElement;
        expect(Array.from(kindSel.options).map((o) => o.value)).toEqual(["GENERALIZATION"]);
        expect(formEl(container).querySelector('input[data-bind="uc.label"]')).toBeNull();
    });

    it("no legal kind between a use case and an actor target: rejected with toast + revert; a legal combo without the current kind auto-switches to 关联", async () => {
        const { container, store } = await mountUc();
        await openRelation(container, "usecase:uc-order", "ur-order-ship");
        const toSel = () => formEl(container).querySelector('select[data-bind-change="uc.to"]') as HTMLSelectElement;
        const fromSel = () => formEl(container).querySelector('select[data-bind-change="uc.from"]') as HTMLSelectElement;
        // usecase → actor target: no legal kind
        await fireEvent.change(toSel(), { target: { value: "ac-admin" } });
        await waitFor(() => expect(toastOf(container)).toBe("这两个元素之间没有可用的关系类型"));
        expect(store.getState().file.model.useCase!.relations.find((r) => r.id === "ur-order-ship")).toMatchObject({ fromId: "uc-order", toId: "uc-ship", kind: "INCLUDE" });
        expect(toSel().value).toBe("uc-ship");
        // 起点 → 管理员 (actor → usecase, legal kind ASSOCIATION; current INCLUDE illegal) ⇒ auto-switch 关联
        await fireEvent.change(fromSel(), { target: { value: "ac-admin" } });
        await waitFor(() => expect(store.getState().file.model.useCase!.relations.find((r) => r.id === "ur-order-ship")).toMatchObject({ fromId: "ac-admin", toId: "uc-ship", kind: "ASSOCIATION" }));
        expect(toastOf(container)).toBe("该组合下已自动切换为「关联」");
        expect(formTitle(container)).toBe("管理员 ── 计算运费");
    });

    it("delete button removes the relation, clears the selection and returns to the model info", async () => {
        const { container, store } = await mountUc();
        await openRelation(container, "actor:ac-customer", "ur-c-browse");
        await fireEvent.click(formEl(container).querySelector('[data-act="uc-del-edge"]') as HTMLElement);
        await waitFor(() => expect(queryByTestId(container, "confirm-dialog")).not.toBeNull());
        expect(byTestId(container, "confirm-dialog").textContent).toContain("删除这条「关联」关系（顾客 → 浏览商品）？");
        await fireEvent.click(byTestId(container, "confirm-ok"));
        await waitFor(() => expect(store.getState().file.model.useCase!.relations.some((r) => r.id === "ur-c-browse")).toBe(false));
        expect(toastOf(container)).toBe("已删除关系");
        expect(formEl(container).textContent).toContain("在左侧或预览里选中一个参与者 / 用例 / 系统边界 / 关系，即可编辑它的属性。");
    });
});

// ---------------------------------------------------------------------------
// AC-264: ＋ 新建关系 sub-form
// ---------------------------------------------------------------------------

describe("new relation box (AC-264)", () => {
    it("actor form: 2 kinds, targets = other actors + use cases; add generalization selects the new relation and toasts", async () => {
        const { container, store } = await mountUc();
        await selectRow(container, "actor:ac-admin");
        await waitFor(() => expect(formTitle(container)).toBe("管理员"));
        await fireEvent.click(formEl(container).querySelector('[data-act="uc-toggle-relbox"]') as HTMLElement);
        const box = byTestId(container, "new-relation-box");
        expect(box).not.toBeNull();
        const kindSel = box.querySelector('[data-role="uc-newrel-kind"]') as HTMLSelectElement;
        const targetSel = box.querySelector('[data-role="uc-newrel-target"]') as HTMLSelectElement;
        expect(Array.from(kindSel.options).map((o) => o.value)).toEqual(["ASSOCIATION", "GENERALIZATION"]);
        expect(kindSel.value).toBe("ASSOCIATION");
        expect(targetSel.options).toHaveLength(11);
        const texts = Array.from(targetSel.options).map((o) => o.textContent);
        expect(texts).toContain("参与者 · 支付网关");
        expect(texts).toContain("用例 · 浏览商品");
        expect(texts.some((t) => t?.includes("管理员"))).toBe(false);
        await fireEvent.change(kindSel, { target: { value: "GENERALIZATION" } });
        await fireEvent.change(targetSel, { target: { value: "ac-paygate" } });
        await fireEvent.click(box.querySelector('[data-act="uc-add-rel-confirm"]') as HTMLElement);
        await waitFor(() => expect(store.getState().file.model.useCase!.relations).toHaveLength(11));
        const added = store.getState().file.model.useCase!.relations[10];
        expect(added).toMatchObject({ kind: "GENERALIZATION", fromId: "ac-admin", toId: "ac-paygate" });
        expect(toastOf(container)).toBe("已新建泛化关系");
        expect(formPill(container)).toBe("关系");
        expect(formTitle(container)).toBe("管理员 ──▷ 支付网关");
        expect(container.querySelector(`.uml-uc-diagram [data-uc-edge="${added.id}"]`)?.classList.contains("is-selected")).toBe(true);
        expect(queryByTestId(container, "new-relation-box")).toBeNull();
    });

    it("use case form: 4 kinds, duplicate rejected with toast while the box stays open, INCLUDE success, association auto-reverses", async () => {
        const { container, store } = await mountUc();
        await selectRow(container, "usecase:uc-order");
        await waitFor(() => expect(formTitle(container)).toBe("下单"));
        await fireEvent.click(formEl(container).querySelector('[data-act="uc-toggle-relbox"]') as HTMLElement);
        let box = byTestId(container, "new-relation-box");
        const kindSel = box.querySelector('[data-role="uc-newrel-kind"]') as HTMLSelectElement;
        const targetSel = box.querySelector('[data-role="uc-newrel-target"]') as HTMLSelectElement;
        expect(Array.from(kindSel.options).map((o) => o.value)).toEqual(["ASSOCIATION", "INCLUDE", "EXTEND", "GENERALIZATION"]);
        expect(kindSel.value).toBe("INCLUDE");
        expect(targetSel.options).toHaveLength(11);
        expect(Array.from(targetSel.options).map((o) => o.textContent)).toContain("参与者 · 顾客");
        expect(Array.from(targetSel.options).map((o) => o.textContent)).toContain("用例 · 计算运费");
        expect(Array.from(targetSel.options).map((o) => o.textContent)).not.toContain("用例 · 下单");
        // duplicate INCLUDE 下单 → 计算运费
        await fireEvent.change(targetSel, { target: { value: "uc-ship" } });
        await fireEvent.click(box.querySelector('[data-act="uc-add-rel-confirm"]') as HTMLElement);
        await waitFor(() => expect(toastOf(container)).toBe("无法添加：已存在相同的「包含」关系（下单 → 计算运费）"));
        expect(store.getState().file.model.useCase!.relations).toHaveLength(10);
        box = byTestId(container, "new-relation-box");
        expect(box).not.toBeNull();
        expect((box.querySelector('[data-role="uc-newrel-kind"]') as HTMLSelectElement).value).toBe("INCLUDE");
        expect((box.querySelector('[data-role="uc-newrel-target"]') as HTMLSelectElement).value).toBe("uc-ship");
        // valid INCLUDE 下单 → 管理商品
        await fireEvent.change(box.querySelector('[data-role="uc-newrel-target"]') as HTMLSelectElement, { target: { value: "uc-manage" } });
        await fireEvent.click(box.querySelector('[data-act="uc-add-rel-confirm"]') as HTMLElement);
        await waitFor(() => expect(store.getState().file.model.useCase!.relations).toHaveLength(11));
        expect(store.getState().file.model.useCase!.relations[10]).toMatchObject({ kind: "INCLUDE", fromId: "uc-order", toId: "uc-manage" });
        expect(toastOf(container)).toBe("已新建包含关系");
        // re-open on 下单: ASSOCIATION → target 管理员 → auto reverse 管理员 → 下单
        await selectRow(container, "usecase:uc-order");
        await waitFor(() => expect(formTitle(container)).toBe("下单"));
        await fireEvent.click(formEl(container).querySelector('[data-act="uc-toggle-relbox"]') as HTMLElement);
        box = byTestId(container, "new-relation-box");
        await fireEvent.change(box.querySelector('[data-role="uc-newrel-kind"]') as HTMLSelectElement, { target: { value: "ASSOCIATION" } });
        await fireEvent.change(box.querySelector('[data-role="uc-newrel-target"]') as HTMLSelectElement, { target: { value: "ac-admin" } });
        await fireEvent.click(box.querySelector('[data-act="uc-add-rel-confirm"]') as HTMLElement);
        await waitFor(() => expect(store.getState().file.model.useCase!.relations).toHaveLength(12));
        expect(store.getState().file.model.useCase!.relations[11]).toMatchObject({ kind: "ASSOCIATION", fromId: "ac-admin", toId: "uc-order" });
        expect(toastOf(container)).toBe("已新建关联关系");
    });

    it("cancel closes the box without creating anything", async () => {
        const { container, store } = await mountUc();
        await selectRow(container, "actor:ac-admin");
        await waitFor(() => expect(formTitle(container)).toBe("管理员"));
        await fireEvent.click(formEl(container).querySelector('[data-act="uc-toggle-relbox"]') as HTMLElement);
        expect(byTestId(container, "new-relation-box")).not.toBeNull();
        await fireEvent.click(byTestId(container, "new-relation-box").querySelector('[data-act="uc-cancel-relbox"]') as HTMLElement);
        await waitFor(() => expect(queryByTestId(container, "new-relation-box")).toBeNull());
        expect(store.getState().file.model.useCase!.relations).toHaveLength(10);
    });
});

// ---------------------------------------------------------------------------
// AC-261 / AC-268: create actions focus the name input
// ---------------------------------------------------------------------------

describe("creating use case objects focuses the name input (D3)", () => {
    it("empty-state button, toolbar buttons and the double-click create menu all focus the name input", async () => {
        // empty state (class-only project → use case view is empty)
        const emptyMount = await mountPanel({ model: createSampleModel(), debounceMs: 5 });
        await fireEvent.click(byTestId(emptyMount.container, "view-tab-usecase"));
        await waitFor(() => expect(byTestId(emptyMount.container, "uc-empty-state")).not.toBeNull());
        await fireEvent.click(byTestId(emptyMount.container, "uc-empty-add"));
        await waitFor(() => expect(emptyMount.store.getState().file.model.useCase?.actors).toHaveLength(1));
        await waitFor(() => expect(document.activeElement).toBe(nameInput(emptyMount.container)));
        await fireEvent.input(nameInput(emptyMount.container), { target: { value: "仓库系统" } });
        await waitFor(() => expect(emptyMount.store.getState().file.model.useCase!.actors[0].name).toBe("仓库系统"));

        const { container, store, svg } = await mountUc();
        // toolbar ＋ 参与者
        await fireEvent.click(byTestId(container, "add-actor"));
        await waitFor(() => expect(store.getState().file.model.useCase!.actors).toHaveLength(5));
        await waitFor(() => expect(document.activeElement).toBe(nameInput(container)));
        expect(formTitle(container)).toBe("新参与者");
        // select boundary → toolbar ＋ 用例 goes into the boundary and focuses
        await selectRow(container, "boundary:sb-shop");
        await waitFor(() => expect(formTitle(container)).toBe("电商订单系统"));
        await fireEvent.click(byTestId(container, "add-usecase"));
        await waitFor(() => expect(store.getState().file.model.useCase!.useCases).toHaveLength(9));
        expect(store.getState().file.model.useCase!.useCases[8].boundaryId).toBe("sb-shop");
        expect(toastOf(container)).toBe("已新建用例（归入「电商订单系统」边界）");
        await waitFor(() => expect(document.activeElement).toBe(nameInput(container)));
        expect(formTitle(container)).toBe("新用例");
        // toolbar ＋ 边界
        await fireEvent.click(byTestId(container, "add-boundary"));
        await waitFor(() => expect(store.getState().file.model.useCase!.boundaries).toHaveLength(2));
        await waitFor(() => expect(document.activeElement).toBe(nameInput(container)));
        expect(formTitle(container)).toBe("新系统边界");
        // double-click blank → 参与者
        await dblClick(svg, 475, 395);
        await waitFor(() => expect(queryByTestId(container, "create-menu")).not.toBeNull());
        await fireEvent.click(byTestId(container, "create-menu").querySelector('[data-create="actor"]') as HTMLElement);
        await waitFor(() => expect(store.getState().file.model.useCase!.actors).toHaveLength(6));
        await waitFor(() => expect(document.activeElement).toBe(nameInput(container)));
        expect(formTitle(container)).toBe("新参与者");
    });
});

// ---------------------------------------------------------------------------
// AC-268 / AC-260 (I3): duplicate settles overlaps with the exact toast
// ---------------------------------------------------------------------------

describe("use case duplicate overlap settlement (AC-268 / I3)", () => {
    it("copy that conflicts with a pinned override yields to the nearest free spot; toast spells out the avoidance", async () => {
        // Calibrate the copy's auto slot in a clean sample.
        const scratch = createSampleProjectModel();
        const copy = duplicateUseCase(scratch, "uc-browse")!;
        const slot = computeUseCaseLayout(scratch.useCase!).ucBoxes[copy.id];
        // Pin 下单 at that slot (= its own auto slot; no conflict on load).
        const model = createSampleProjectModel();
        const pinned = { x: Math.round(slot.x), y: Math.round(slot.y) };
        model.useCase!.layout = { useCases: { "uc-order": { ...pinned } } };
        const { container, store } = await mountUc(model);
        await selectRow(container, "usecase:uc-browse");
        await waitFor(() => expect(formTitle(container)).toBe("浏览商品"));
        await fireEvent.click(formEl(container).querySelector('[data-act="uc-dup-usecase"]') as HTMLElement);
        await waitFor(() => expect(store.getState().file.model.useCase!.useCases).toHaveLength(9));
        const uc = store.getState().file.model.useCase!;
        const cc = uc.useCases[1];
        expect(cc.name).toBe("浏览商品 副本");
        expect(formTitle(container)).toBe("浏览商品 副本");
        expect(toastOf(container)).toBe("已复制；已自动避让重叠：浏览商品 副本 移到最近空位（位置已保存、导出同步；「重置布局」可恢复自动布局）");
        const lay = uc.layout!.useCases!;
        expect(lay["uc-order"]).toEqual(pinned);
        expect(lay[cc.id]).toBeDefined();
        expect(lay[cc.id].x !== pinned.x || lay[cc.id].y !== pinned.y).toBe(true);
        expect(Object.keys(lay)).toHaveLength(2);
    });
});

// ---------------------------------------------------------------------------
// AC-285: clear model / load sample confirm copy + behaviour
// ---------------------------------------------------------------------------

describe("clear model & load sample confirm copy covers both diagrams (AC-285)", () => {
    it("clear model confirmation names both diagrams and manual layout; confirming clears the whole project", async () => {
        const { container, store } = await mountUc();
        await selectRow(container, "actor:ac-customer");
        await waitFor(() => expect(formTitle(container)).toBe("顾客"));
        // deselect via canvas blank → model info
        await press(container.querySelector(".uml-uc-diagram") as Element, 480, 395);
        await waitFor(() => expect(formEl(container).querySelector('[data-act="clear-model"]')).not.toBeNull());
        await fireEvent.click(formEl(container).querySelector('[data-act="clear-model"]') as HTMLElement);
        await waitFor(() => expect(queryByTestId(container, "confirm-dialog")).not.toBeNull());
        const dialog = byTestId(container, "confirm-dialog");
        expect(dialog.textContent).toContain("清空模型");
        expect(dialog.textContent).toContain("类图：限界上下文、类、接口、关系与备注");
        expect(dialog.textContent).toContain("用例图：参与者、用例、系统边界与关系");
        expect(dialog.textContent).toContain("及手动布局");
        await fireEvent.click(byTestId(container, "confirm-ok"));
        await waitFor(() => expect(store.getState().file.model.useCase).toBeUndefined());
        expect(store.getState().file.model.packages).toHaveLength(0);
        expect(store.getState().file.model.classifiers).toHaveLength(0);
        expect(toastOf(container)).toBe("已清空模型");
        expect(byTestId(container, "uc-empty-state")).not.toBeNull();
    });

    it("load sample confirmation mentions class + use case samples; confirming loads both diagrams", async () => {
        const { container, store } = await mountUc();
        await fireEvent.click(formEl(container).querySelector('[data-act="sample"]') as HTMLElement);
        await waitFor(() => expect(queryByTestId(container, "confirm-dialog")).not.toBeNull());
        const dialog = byTestId(container, "confirm-dialog");
        expect(dialog.textContent).toContain("将把示例模型作为新内容并入当前工程");
        expect(dialog.textContent).toContain("并入示例");
        await fireEvent.click(byTestId(container, "confirm-ok"));
        // 0.13.0 §26.2: merge appends the sample (existing use case actors kept → 4 + 4; packages 3 + 3).
        await waitFor(() => expect(store.getState().file.model.useCase?.actors).toHaveLength(8));
        expect(store.getState().file.model.packages).toHaveLength(6);
        expect(store.getState().file.model.useCase!.useCases).toHaveLength(16);
        expect(store.getState().file.model.useCase!.relations).toHaveLength(20);
        expect(toastOf(container)).toContain("已并入示例（新增 3 个限界上下文、6 个类 / 接口、5 条关系、13 个用例图元素、1 张时序图；已有图形未改动）");
    });
});

// ---------------------------------------------------------------------------
// AC-281 / AC-284: English forms + help v0.7.0 entries
// ---------------------------------------------------------------------------

describe("English use case forms & help v0.7.0 (AC-281 / AC-284)", () => {
    it("en_US: model info, use case form, relation form and copy names are fully translated", async () => {
        const { container, store } = await mountUc(createSampleProjectModel(), { lang: "en_US" });
        const form = formEl(container);
        expect(form.textContent).not.toMatch(/[㐀-鿿]/);
        expect(form.textContent).toContain(enMessages.ucFormPlaceholderNone);
        expect(byTestId(container, "model-info-stats").textContent).toBe("4 actors · 8 use cases · 1 system boundaries · 10 relations");
        expect(form.querySelector('[data-act="sample"]')?.textContent).toBe("Load sample model");
        expect(form.querySelector('[data-act="clear-model"]')?.textContent).toBe("Clear model");
        expect(form.textContent).toContain("Use Case Diagram");
        // use case form
        await selectRow(container, "usecase:uc-pay");
        await waitFor(() => expect(formTitle(container)).toBe("支付订单"));
        expect(formPill(container)).toBe("Use Case");
        const buttons = Array.from(formEl(container).querySelectorAll("button")).map((b) => (b.textContent ?? "").trim());
        expect(buttons.every((text) => !/[㐀-鿿]/.test(text))).toBe(true);
        expect(buttons).toContain("Duplicate");
        expect(buttons).toContain("Delete use case");
        const boundarySel = formEl(container).querySelector('select[data-bind-change="uc.boundaryId"]') as HTMLSelectElement;
        expect(boundarySel.options[0].textContent).toBe("(Unassigned)");
        // duplicate in English: suffix " copy", unnamed "Untitled"
        await fireEvent.input(nameInput(container), { target: { value: "" } });
        await fireEvent.click(formEl(container).querySelector('[data-act="uc-dup-usecase"]') as HTMLElement);
        await waitFor(() => expect(store.getState().file.model.useCase!.useCases).toHaveLength(9));
        expect(store.getState().file.model.useCase!.useCases[3].name).toBe("Untitled copy");
        expect(formTitle(container)).toBe("Untitled copy");
        expect(toastOf(container)).toBe("Duplicated");
        // relation form in English
        await openRelation(container, "usecase:uc-order", "ur-cancel-order");
        expect(formPill(container)).toBe("Relation");
        const kindSel = formEl(container).querySelector('select[data-bind-change="uc.kind"]') as HTMLSelectElement;
        const optionTexts = Array.from(kindSel.options).map((o) => o.textContent ?? "");
        expect(optionTexts.some((t) => /Include/.test(t))).toBe(true);
        expect(optionTexts.some((t) => /Extend/.test(t))).toBe(true);
        expect(optionTexts.some((t) => /Generalization/.test(t))).toBe(true);
        expect(byTestId(container, "rel-desc").textContent).toBe(enMessages["ucRelDesc.EXTEND"]);
        // static form labels are English (user data and list option names stay verbatim)
        const labels = Array.from(formEl(container).querySelectorAll(".uml-flabel")).map((el) => el.textContent ?? "");
        expect(labels.length).toBeGreaterThanOrEqual(3);
        expect(labels.every((text) => !/[㐀-鿿]/.test(text))).toBe(true);
    });

    it("zh / en help dialog: v0.7.0 heading, seven entries (incl. compatibility note and bounded context-drag rules) and the v0.8.0 section + helpFoot line, after v0.6.0", async () => {
        const zhMount = await mountPanel({ model: createSampleProjectModel(), lang: "zh_CN" });
        await fireEvent.click(zhMount.container.querySelector("#uml-btn-help") as HTMLElement);
        const zhText = byTestId(zhMount.container, "help-dialog").textContent ?? "";
        expect(zhText).toContain("v0.7.0 用例图、顶栏视图切换与模型结构树分类");
        for (const key of ["helpV07_1", "helpV07_2", "helpV07_3", "helpV07_4", "helpV07_5", "helpV07_6", "helpV07_7", "helpFoot6"]) {
            expect(zhText, key).toContain(zhMessages[key]);
        }
        expect(zhText).toContain("用例图仅 0.7.0 及以上识别；旧版打开并保存含用例图的工程会丢弃用例图数据（类图保留），请升级后再编辑。");
        // #102 (v1.11): v0.7.0 also documents the package-drag rules.
        expect(zhText).toContain("拖限界上下文不重排其它元素：拖动根限界上下文或嵌套限界上下文（移动 / 改大小）松手后，其它限界上下文、类 / 接口保持拖动前的位置不动、不重排");
        // 0.8.0: helpFoot6 now carries the v1.12 §21 / Demo v15 line.
        expect(zhText).toContain("0.8.0 新增口径：规格 v1.12 正式版 §21（用例图「＋」处理与「边界处理」），行为参照 Demo v15。");
        // #102: the v6 manual-node note is limited to node drags; v1.2 package notes add the keep-in-place sentence.
        expect(zhText).toContain("拖节点松手后你看到的是：被拖节点稳稳停在落点");
        expect(zhText).toContain("松手后其它限界上下文 / 类 / 接口保持原位不动（见 v0.7.0 说明）");
        expect(zhText.indexOf("v0.7.0 用例图")).toBeGreaterThan(zhText.indexOf("v0.6.0 双击连线切换关系类型"));
        expect(zhText.indexOf(zhMessages.helpFoot6)).toBeGreaterThan(zhText.indexOf(zhMessages.helpFoot5));
        expect(zhText).toContain("v0.6.0 双击连线切换关系类型与模型结构树收缩 / 展开");

        const enMount = await mountPanel({ model: createSampleProjectModel(), lang: "en_US" });
        await fireEvent.click(enMount.container.querySelector("#uml-btn-help") as HTMLElement);
        const enText = byTestId(enMount.container, "help-dialog").textContent ?? "";
        expect(enText).toContain("v0.7.0 use case diagram, view tabs & model tree categories");
        expect(enText).toContain(enMessages.helpFoot6);
        expect(enText).toMatch(/Use Case/i);
        expect(enText).toContain("v1.12");
        expect(enText).toContain("Demo v15");
        expect(enText).toContain(enMessages.helpV07_7);
        expect(enText).toContain("What you see after dragging a node and releasing");
        expect(enText).toContain("after release every other bounded context / class / interface keeps its position (see the v0.7.0 notes)");
        for (const key of ["helpV07_1", "helpV07_2", "helpV07_3", "helpV07_4", "helpV07_5", "helpV07_6", "helpV07_7"]) {
            expect(enText, key).toContain(enMessages[key]);
        }
    });
});

// ---------------------------------------------------------------------------
// AC-281: i18n keys for the D3 forms
// ---------------------------------------------------------------------------

describe("D3 i18n keys (zh_CN / en_US)", () => {
    it("zh / en key sets stay aligned (568 keys incl. 0.9.0 line-style, note-pick, help & update keys) and the relation label / description keys exist for all 4 kinds", () => {
        expect(Object.keys(zhMessages).sort()).toEqual(Object.keys(enMessages).sort());
        expect(Object.keys(zhMessages).length).toBe(744);
        expect(Object.keys(enMessages).length).toBe(744);
        for (const kind of ["ASSOCIATION", "INCLUDE", "EXTEND", "GENERALIZATION"]) {
            expect(zhMessages[`ucRelLabel.${kind}`], kind).toBeTruthy();
            expect(enMessages[`ucRelLabel.${kind}`], kind).toBeTruthy();
            expect(zhMessages[`ucRelDesc.${kind}`], kind).toBeTruthy();
            expect(enMessages[`ucRelDesc.${kind}`], kind).toBeTruthy();
        }
        for (const key of [
            "ucModelInfoStats",
            "ucModelInfoViewHint",
            "pillUcActor",
            "pillUcUseCase",
            "pillUcBoundary",
            "actorWord",
            "useCaseWord",
            "boundaryWord",
            "useCaseBoundaryOf",
            "ucUnassignedBoundaryOption",
            "ucBoundaryStats",
            "ucCreateInsideBoundary",
            "ucNewRelHint",
            "ucNoOtherNodes",
            "ucToastNeedTarget",
            "ucRelLabelPlaceholder",
            "ucRelFixedStereo",
            "ucRelNoLabel",
            "ucRelDoubleClickHint",
            "ucToastModifyFailed",
            "toastUcDuplicatedAvoid",
            "toastUcCreatedUseCaseHere",
            "toastUcBoundaryMoved",
            "toastUcBoundaryResized",
            "helpH5V07",
            "helpV07_7",
            "helpH5V08",
            "helpV08_1",
            "helpV08_2",
            "helpV08_3",
            "helpV08_4",
            "helpV08_5",
            "helpV08_6",
            "helpFoot6"
        ]) {
            expect(typeof zhMessages[key], `zh ${key}`).toBe("string");
            expect(typeof enMessages[key], `en ${key}`).toBe("string");
            expect(zhMessages[key].trim(), `zh ${key}`).not.toBe("");
            expect(enMessages[key].trim(), `en ${key}`).not.toBe("");
        }
    });
});
