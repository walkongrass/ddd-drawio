import { fireEvent, waitFor } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { computeSequenceLayout } from "@/model/drawio/sequenceLayout";
import { createFullSampleModel, createSampleModel, createSampleProjectModel, createSequenceSample } from "@/model/uml/sample";
import type { Model, SequenceDiagram } from "@/model/uml/types";
import { byTestId, enMessages, mountPanel, queryByTestId, zhMessages } from "./helpers";

// ---------------------------------------------------------------------------
// 0.12.0 D2 (task #144): sequence diagram UI wiring — third tab, tree
// category + sub-rows, read-only SVG canvas, forms + reference dropdown,
// delete confirms / cascade, undo snapshot, locateIssue, clear / sample.
// Spec v1.17 §25.2 / §25.5 / §25.6–25.9 (AC-418–423 / 430 / 445 / 447–449 /
// 453–458 / 462).
// ---------------------------------------------------------------------------

function seqModel(): Model {
    const model = createSampleProjectModel();
    model.sequence = createSequenceSample();
    return model;
}

function seqOnly(): Model {
    return { name: "仅时序图", packages: [], classifiers: [], relations: [], sequence: createSequenceSample() };
}

function emptySeq(): Model {
    return { name: "空时序图", packages: [], classifiers: [], relations: [], sequence: [] };
}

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

async function mountSeq(model: Model = seqModel(), options: { lang?: "zh_CN" | "en_US" } = {}) {
    const mounted = await mountPanel({ model, debounceMs: 5, lang: options.lang });
    await fireEvent.click(byTestId(mounted.container, "view-tab-sequence"));
    await waitFor(() => expect(byTestId(mounted.container, "view-tab-sequence").getAttribute("aria-selected")).toBe("true"));
    return mounted;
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

function toastOf(container: HTMLElement): string {
    return byTestId(container, "toast").textContent ?? "";
}

function seqSvg(container: HTMLElement): SVGSVGElement | null {
    return container.querySelector(".uml-seq-diagram") as SVGSVGElement | null;
}

async function svgWithMock(container: HTMLElement): Promise<SVGSVGElement> {
    const svg = seqSvg(container);
    if (!svg) {
        throw new Error("sequence svg not mounted");
    }
    mockSvgRect(svg, 800, 600);
    return svg;
}

async function pressCombo(container: HTMLElement, init: Record<string, unknown>): Promise<KeyboardEvent> {
    const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
    window.dispatchEvent(event);
    return event;
}

async function assertPanelFocused(container: HTMLElement): Promise<void> {
    await fireEvent.pointerDown(container.querySelector(".uml-model-panel") as Element, { button: 0 });
}

function currentSeq(container: HTMLElement, index = 0): SequenceDiagram | undefined {
    return (window as unknown as { __seqModel?: Model }).__seqModel?.sequence?.[index] ?? undefined;
}

beforeEach(() => {
    vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// AC-418: third view tab
// ---------------------------------------------------------------------------

describe("AC-418 — third view tab 时序图", () => {
    it("renders three tabs (类图 | 用例图 | 时序图) with roving tabindex and the sequence pane", async () => {
        const { container } = await mountPanel({ model: seqModel() });
        const tabs = container.querySelectorAll('[role="tab"]');
        expect(tabs).toHaveLength(3);
        const seqTab = byTestId(container, "view-tab-sequence");
        expect(seqTab.getAttribute("role")).toBe("tab");
        expect(seqTab.getAttribute("data-view")).toBe("sequence");
        expect(seqTab.getAttribute("id")).toBe("uml-tab-sequence");
        expect(seqTab.textContent).toBe("时序图");
        expect(seqTab.getAttribute("aria-selected")).toBe("false");
        expect(seqTab.getAttribute("tabindex")).toBe("-1");
        await fireEvent.click(seqTab);
        await waitFor(() => expect(seqTab.getAttribute("aria-selected")).toBe("true"));
        expect(seqTab.getAttribute("tabindex")).toBe("0");
        expect(byTestId(container, "view-tab-class").getAttribute("aria-selected")).toBe("false");
        expect(byTestId(container, "view-tab-usecase").getAttribute("aria-selected")).toBe("false");
        expect(container.querySelector(".uml-canvas-pane")?.getAttribute("data-view")).toBe("sequence");
        expect(seqSvg(container)).not.toBeNull();
        expect(container.querySelector(".uml-diagram[data-sel]")).toBeNull();
        expect(container.querySelector(".uml-uc-diagram")).toBeNull();
    });

    it("← / → cycle through three tabs, Home = 类图, End = 时序图, focus follows", async () => {
        const { container } = await mountPanel({ model: seqModel() });
        const classTab = byTestId(container, "view-tab-class");
        classTab.focus();
        await fireEvent.keyDown(classTab, { key: "ArrowRight" });
        await waitFor(() => expect(byTestId(container, "view-tab-usecase").getAttribute("aria-selected")).toBe("true"));
        await waitFor(() => expect(document.activeElement).toBe(byTestId(container, "view-tab-usecase")));
        await fireEvent.keyDown(byTestId(container, "view-tab-usecase"), { key: "ArrowRight" });
        await waitFor(() => expect(byTestId(container, "view-tab-sequence").getAttribute("aria-selected")).toBe("true"));
        await waitFor(() => expect(document.activeElement).toBe(byTestId(container, "view-tab-sequence")));
        await fireEvent.keyDown(byTestId(container, "view-tab-sequence"), { key: "ArrowRight" });
        await waitFor(() => expect(byTestId(container, "view-tab-class").getAttribute("aria-selected")).toBe("true"));
        await waitFor(() => expect(document.activeElement).toBe(byTestId(container, "view-tab-class")));
        await fireEvent.keyDown(byTestId(container, "view-tab-class"), { key: "ArrowLeft" });
        await waitFor(() => expect(byTestId(container, "view-tab-sequence").getAttribute("aria-selected")).toBe("true"));
        await fireEvent.keyDown(byTestId(container, "view-tab-sequence"), { key: "Home" });
        await waitFor(() => expect(byTestId(container, "view-tab-class").getAttribute("aria-selected")).toBe("true"));
        await fireEvent.keyDown(byTestId(container, "view-tab-class"), { key: "End" });
        await waitFor(() => expect(byTestId(container, "view-tab-sequence").getAttribute("aria-selected")).toBe("true"));
        expect(document.activeElement).toBe(byTestId(container, "view-tab-sequence"));
    });

    it("switching is pure view state: zoom / scroll reset, each diagram keeps its own selection", async () => {
        const { container, store } = await mountSeq();
        // select a participant in the sequence view, zoom in, scroll
        await fireEvent.click(container.querySelector('.uml-tree [data-testid="tree-seq-participant-sp-order"]') as HTMLElement);
        await waitFor(() => expect(formTitle(container)).toBe("订单服务"));
        await fireEvent.click(container.querySelector("#uml-zoom-in") as HTMLButtonElement);
        await waitFor(() => expect(byTestId(container, "zoom-pct").textContent).toBe("125%"));
        const scroll = container.querySelector(".uml-canvas-scroll") as HTMLDivElement;
        scroll.scrollLeft = 50;
        scroll.scrollTop = 30;
        const revBefore = store.getState().file.rev;
        const modelBefore = JSON.stringify(store.getState().file.model);
        await fireEvent.click(byTestId(container, "view-tab-class"));
        expect(byTestId(container, "zoom-pct").textContent).toBe("100%");
        expect(scroll.scrollLeft).toBe(0);
        expect(scroll.scrollTop).toBe(0);
        // class selection is independent
        await fireEvent.click(container.querySelector('.uml-tree [data-sel="classifier:n-order"]') as HTMLElement);
        await waitFor(() => expect(formTitle(container)).toBe("订单 Order"));
        // back to sequence: sequence selection remembered
        await fireEvent.click(byTestId(container, "view-tab-sequence"));
        await waitFor(() => expect(formTitle(container)).toBe("订单服务"));
        expect(container.querySelector('.uml-tree [data-testid="tree-seq-participant-sp-order"]')?.classList.contains("on")).toBe(true);
        expect(store.getState().file.rev).toBe(revBefore);
        expect(JSON.stringify(store.getState().file.model)).toBe(modelBefore);
    });
});

// ---------------------------------------------------------------------------
// AC-419: tree categories and sequence sub-rows
// ---------------------------------------------------------------------------

describe("AC-419 — left tree: third category + diagram / participant / message / note rows", () => {
    it("renders 类图 / 用例图 / 时序图 category rows at level 1, expanded by default", async () => {
        const { container } = await mountPanel({ model: seqModel() });
        const cat = byTestId(container, "tree-cat-sequence");
        expect(cat.getAttribute("role")).toBe("treeitem");
        expect(cat.getAttribute("aria-level")).toBe("1");
        expect(cat.getAttribute("aria-expanded")).toBe("true");
        expect(cat.getAttribute("data-tree-cat")).toBe("sequence");
        expect(cat.getAttribute("data-tree-row")).toBe("cat:sequence");
        expect(cat.querySelector(".uml-t-name")?.textContent).toBe("时序图");
        expect(cat.querySelector('[data-tree-toggle="cat:sequence"]')).not.toBeNull();
        expect(byTestId(container, "tree-cat-class")).not.toBeNull();
        expect(byTestId(container, "tree-cat-usecase")).not.toBeNull();
        // rows: diagram -> participants -> messages -> notes in array order
        const ids = Array.from(container.querySelectorAll(".uml-tree [data-seq-row]")).map((el) => el.getAttribute("data-testid") ?? "");
        expect(ids).toContain("tree-sd-sd-order");
        expect(ids).toContain("tree-seq-participant-sp-customer");
        expect(ids).toContain("tree-seq-message-sm-1");
        expect(ids).toContain("tree-seq-note-sn-1");
        expect(ids.indexOf("tree-sd-sd-order")).toBeLessThan(ids.indexOf("tree-seq-participant-sp-customer"));
        expect(ids.indexOf("tree-seq-participant-sp-pay")).toBeLessThan(ids.indexOf("tree-seq-message-sm-1"));
        expect(ids.indexOf("tree-seq-message-sm-7")).toBeLessThan(ids.indexOf("tree-seq-note-sn-1"));
        // diagram row carries the 时序图 sub label
        expect(byTestId(container, "tree-sd-sd-order").querySelector(".uml-t-sub")?.textContent).toBe("时序图");
    });

    it("collapses / expands the sequence category and category activation switches view (arrow click does not switch)", async () => {
        const { container } = await mountPanel({ model: seqModel() });
        // arrow only collapses (class stays active)
        await fireEvent.click(container.querySelector('[data-tree-toggle="cat:sequence"]') as HTMLElement);
        expect(byTestId(container, "tree-cat-sequence").getAttribute("aria-expanded")).toBe("false");
        expect(byTestId(container, "view-tab-class").getAttribute("aria-selected")).toBe("true");
        expect(queryByTestId(container, "tree-sd-sd-order")).toBeNull();
        await fireEvent.click(container.querySelector('[data-tree-toggle="cat:sequence"]') as HTMLElement);
        expect(byTestId(container, "tree-sd-sd-order")).not.toBeNull();
        // click text activates the sequence view
        await fireEvent.click(byTestId(container, "tree-cat-sequence"));
        await waitFor(() => expect(byTestId(container, "view-tab-sequence").getAttribute("aria-selected")).toBe("true"));
        expect(byTestId(container, "tree-cat-sequence").classList.contains("on")).toBe(true);
        // keyboard: ← collapses, → expands, Enter activates
        const cat = byTestId(container, "tree-cat-sequence");
        cat.focus();
        await fireEvent.click(byTestId(container, "view-tab-class"));
        await fireEvent.keyDown(cat, { key: "ArrowLeft" });
        await waitFor(() => expect(byTestId(container, "tree-cat-sequence").getAttribute("aria-expanded")).toBe("false"));
        await fireEvent.keyDown(cat, { key: "ArrowRight" });
        await waitFor(() => expect(byTestId(container, "tree-cat-sequence").getAttribute("aria-expanded")).toBe("true"));
        await fireEvent.keyDown(cat, { key: "Enter" });
        await waitFor(() => expect(byTestId(container, "view-tab-sequence").getAttribute("aria-selected")).toBe("true"));
    });

    it("clicking a sequence sub-row selects the object and switches to the sequence view (cross-diagram auto-switches activeSeqId)", async () => {
        const model = seqModel();
        model.sequence = [...createSequenceSample()];
        model.sequence.push({
            id: "sd-2",
            name: "退款流程",
            participants: [{ id: "sp-refund", name: "退款服务" }],
            messages: []
        });
        const { container } = await mountPanel({ model });
        // from the class view: clicking a participant row switches to sequence + selects
        await fireEvent.click(byTestId(container, "tree-seq-participant-sp-stock"));
        await waitFor(() => expect(byTestId(container, "view-tab-sequence").getAttribute("aria-selected")).toBe("true"));
        expect(formTitle(container)).toBe("库存服务");
        expect(byTestId(container, "tree-seq-participant-sp-stock").classList.contains("on")).toBe(true);
        // click a message row
        await fireEvent.click(byTestId(container, "tree-seq-message-sm-6"));
        await waitFor(() => expect(formPill(container)).toBe("消息"));
        expect(formTitle(container)).toContain("订单服务");
        expect((formEl(container).querySelector('input[data-bind="seq.label"]') as HTMLInputElement).value).toBe("publish OrderPlaced");
        // click a note row
        await fireEvent.click(byTestId(container, "tree-seq-note-sn-1"));
        await waitFor(() => expect(formPill(container)).toBe("注释"));
        // an object that lives in the second diagram auto-switches activeSeqId
        await fireEvent.click(byTestId(container, "tree-sd-sd-2"));
        await waitFor(() => expect(formTitle(container)).toBe("退款流程"));
        await fireEvent.click(byTestId(container, "tree-seq-participant-sp-customer"));
        await waitFor(() => expect(formTitle(container)).toBe("顾客"));
        // the participant lives in the first diagram → activeSeqId switched back to it (diagram form's switch select follows)
        expect(byTestId(container, "tree-seq-participant-sp-customer").classList.contains("on")).toBe(true);
        expect(seqSvg(container)?.querySelector('[data-seq-participant="sp-customer"]')?.classList.contains("is-selected")).toBe(true);
        await fireEvent.click(byTestId(container, "tree-sd-sd-2"));
        await waitFor(() => expect(formTitle(container)).toBe("退款流程"));
        expect(byTestId(container, "tree-sd-sd-2").classList.contains("on")).toBe(true);
    });

    it("double-clicking a diagram row toggles its children; a diagram without children has no arrow", async () => {
        const model = seqModel();
        model.sequence![0].notes = undefined;
        const { container } = await mountPanel({ model });
        const row = byTestId(container, "tree-sd-sd-order");
        expect(row.getAttribute("aria-expanded")).toBe("true");
        await fireEvent.click(container.querySelector('[data-tree-toggle="sd:sd-order"]') as HTMLElement);
        expect(byTestId(container, "tree-sd-sd-order").getAttribute("aria-expanded")).toBe("false");
        expect(queryByTestId(container, "tree-seq-participant-sp-customer")).toBeNull();
        await fireEvent.click(container.querySelector('[data-tree-toggle="sd:sd-order"]') as HTMLElement);
        expect(byTestId(container, "tree-seq-participant-sp-customer")).not.toBeNull();
    });

    it("empty sequence category shows treeCatSequenceEmpty", async () => {
        const { container } = await mountPanel({ model: createSampleProjectModel() });
        expect(byTestId(container, "tree-cat-sequence-empty").textContent).toBe(zhMessages.treeCatSequenceEmpty);
    });

    it("a fully empty model shows the tree empty hint that mentions 「＋ 时序图」", async () => {
        const { container } = await mountPanel();
        const tree = byTestId(container, "tree-empty");
        expect(tree.textContent).toContain("＋ 时序图");
    });

    it("a participant that references a class shows 「· 引用」 in its tree row and the live target name", async () => {
        const model = seqModel();
        model.sequence![0].participants.push({ id: "sp-ref", name: "快照名", ref: { kind: "classifier", id: "n-order" } });
        const { container } = await mountPanel({ model });
        const row = byTestId(container, "tree-seq-participant-sp-ref");
        expect(row.textContent).toContain("订单 Order");
        expect(row.textContent).toContain("引用");
    });
});

// ---------------------------------------------------------------------------
// AC-420 / AC-458: toolbar, counts, legend, add buttons
// ---------------------------------------------------------------------------

describe("AC-420 / AC-458 — sequence toolbar, counts, legend and add actions", () => {
    it("shows the three sequence buttons and hides class / use case buttons; counts + legend follow the active diagram", async () => {
        const { container } = await mountPanel({ model: seqModel() });
        await fireEvent.click(byTestId(container, "view-tab-sequence"));
        expect(byTestId(container, "btn-add-seq-diagram").textContent).toBe("＋ 时序图");
        expect(byTestId(container, "btn-add-seq-participant").textContent).toBe("＋ 参与者");
        expect(byTestId(container, "btn-add-seq-message").textContent).toBe("＋ 消息");
        expect(queryByTestId(container, "add-package")).toBeNull();
        expect(queryByTestId(container, "add-actor")).toBeNull();
        expect(byTestId(container, "tree-counts").textContent).toBe("1 张时序图 · 4 参与者 · 7 消息");
        const legend = container.querySelector(".uml-tree-legend")?.textContent ?? "";
        expect(legend).toContain("参与者");
        expect(legend).toContain("消息");
        expect(legend).toContain("注释");
        // class view restores the class toolbar
        await fireEvent.click(byTestId(container, "view-tab-class"));
        expect(queryByTestId(container, "btn-add-seq-diagram")).toBeNull();
        expect(byTestId(container, "add-package")).not.toBeNull();
    });

    it("no diagram → counts show 「0 张时序图」 and + participant / + message toast 请先新建一张时序图", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        await fireEvent.click(byTestId(container, "view-tab-sequence"));
        expect(byTestId(container, "tree-counts").textContent).toBe("0 张时序图");
        await fireEvent.click(byTestId(container, "btn-add-seq-participant"));
        expect(toastOf(container)).toBe("请先新建一张时序图");
        await fireEvent.click(byTestId(container, "btn-add-seq-message"));
        expect(toastOf(container)).toBe("请先新建一张时序图");
        expect(store.getState().file.model.sequence).toBeUndefined();
    });

    it("+ 时序图 creates 新时序图, selects it and focuses the name input", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        await fireEvent.click(byTestId(container, "view-tab-sequence"));
        await fireEvent.click(byTestId(container, "btn-add-seq-diagram"));
        const diag = store.getState().file.model.sequence![0];
        expect(diag.name).toBe("新时序图");
        expect(diag.participants).toEqual([]);
        expect(diag.messages).toEqual([]);
        expect(toastOf(container)).toBe("已新建时序图");
        await waitFor(() => expect(formTitle(container)).toBe("新时序图"));
        await waitFor(() => expect(document.activeElement).toBe(formEl(container).querySelector('input[data-bind="seq.name"]')));
    });

    it("+ 参与者 adds 新参与者 to the current diagram, selects it and focuses the name input", async () => {
        const { container, store } = await mountSeq();
        await fireEvent.click(byTestId(container, "btn-add-seq-participant"));
        const diag = store.getState().file.model.sequence![0];
        expect(diag.participants).toHaveLength(5);
        const added = diag.participants[4];
        expect(added.name).toBe("新参与者");
        expect(added.ref).toBeUndefined();
        expect(toastOf(container)).toBe("已新建参与者");
        await waitFor(() => expect(formTitle(container)).toBe("新参与者"));
        await waitFor(() => expect(document.activeElement).toBe(formEl(container).querySelector('input[data-bind="seq.participantName"]')));
    });

    it("+ 消息 needs a participant (toast), otherwise adds sync first → second, or self-call with one participant, and focuses the label", async () => {
        const onlyOne: Model = {
            name: "仅时序图",
            packages: [],
            classifiers: [],
            relations: [],
            sequence: [{ id: "sd-1", name: "单参与者", participants: [{ id: "sp-a", name: "甲" }], messages: [] }]
        };
        const { container, store } = await mountPanel({ model: onlyOne });
        await fireEvent.click(byTestId(container, "view-tab-sequence"));
        // needs at least 1 participant
        const emptyDiag: Model = { ...onlyOne, sequence: [{ id: "sd-1", name: "空图", participants: [], messages: [] }] };
        const m2 = await mountPanel({ model: emptyDiag });
        await fireEvent.click(byTestId(m2.container, "view-tab-sequence"));
        await fireEvent.click(byTestId(m2.container, "btn-add-seq-message"));
        expect(toastOf(m2.container)).toBe("请先添加至少 1 个参与者");
        expect(m2.store.getState().file.model.sequence![0].messages).toHaveLength(0);
        // single participant → self-call
        await fireEvent.click(byTestId(container, "btn-add-seq-message"));
        const selfMsg = store.getState().file.model.sequence![0].messages[0];
        expect(selfMsg.kind).toBe("sync");
        expect(selfMsg.fromId).toBe("sp-a");
        expect(selfMsg.toId).toBe("sp-a");
        expect(selfMsg.label).toBe("");
        expect(toastOf(container)).toBe("已新建消息");
        await waitFor(() => expect(document.activeElement).toBe(formEl(container).querySelector('input[data-bind="seq.label"]')));
        // two participants → first → second
        const two = await mountSeq();
        await fireEvent.click(byTestId(two.container, "btn-add-seq-message"));
        const diag = two.store.getState().file.model.sequence![0];
        expect(diag.messages).toHaveLength(8);
        expect(diag.messages[7]).toMatchObject({ kind: "sync", fromId: "sp-customer", toId: "sp-order", label: "" });
    });

    it("empty state: no diagram → seqEmptyTitle / seqEmptyDesc / ＋ 新建时序图; a new empty diagram still shows the empty state without a preview", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        await fireEvent.click(byTestId(container, "view-tab-sequence"));
        expect(queryByTestId(container, "empty-state")).toBeNull();
        const empty = byTestId(container, "seq-empty-state");
        expect(empty.textContent).toContain("还没有时序图内容");
        expect(empty.textContent).toContain("从左侧「＋ 时序图 / ＋ 参与者 / ＋ 消息」开始，或加载示例看看时序图效果。");
        expect(seqSvg(container)).toBeNull();
        expect(byTestId(container, "canvas-caption").textContent).toBe("实时预览 · 时序图（与导出 .drawio 同布局）");
        await fireEvent.click(byTestId(container, "seq-empty-add"));
        await waitFor(() => expect(store.getState().file.model.sequence).toHaveLength(1));
        expect(store.getState().file.model.sequence![0].participants).toEqual([]);
        expect(byTestId(container, "seq-empty-state")).not.toBeNull();
        expect(seqSvg(container)).toBeNull();
        // the empty diagram stays in the model (persisted, not dropped by normalize)
        expect(store.getState().file.model.sequence![0].id).toBeTruthy();
        expect(byTestId(container, "tree-sd-" + store.getState().file.model.sequence![0].id)).not.toBeNull();
    });
});

// ---------------------------------------------------------------------------
// AC-490 (revises AC-421 / AC-422): interactive SVG canvas — click selection kept,
// lifeline drag-to-link, header / message drag-to-reorder (spec v1.18 §26.3–§26.4)
// ---------------------------------------------------------------------------

describe("AC-490 — interactive sequence canvas, selection, caption, disabled reset layout", () => {
    it("renders participants / lifelines / activations / messages / labels / notes from computeSequenceLayout", async () => {
        const { container } = await mountSeq();
        const svg = await svgWithMock(container);
        const layout = computeSequenceLayout(createSequenceSample()[0], seqModel());
        expect(svg.getAttribute("viewBox")).toBe(`0 0 ${layout.width} ${layout.height}`);
        expect(svg.getAttribute("aria-label")).toBe("时序图预览");
        expect(byTestId(container, "canvas-caption").textContent).toBe(`实时预览 · 时序图（与导出 .drawio 同布局 · ${layout.width}×${layout.height}）`);
        expect(svg.querySelectorAll("[data-seq-participant]")).toHaveLength(4);
        expect(svg.querySelectorAll("[data-seq-lifeline]")).toHaveLength(4);
        expect(svg.querySelectorAll("[data-seq-message]")).toHaveLength(7);
        expect(svg.querySelectorAll("[data-seq-label]")).toHaveLength(7);
        expect(svg.querySelectorAll("[data-seq-note]")).toHaveLength(2);
        expect(svg.querySelectorAll("[data-seq-activation]").length).toBe(layout.activations.length);
        expect(svg.querySelector('[data-seq-message="sm-1"]')?.getAttribute("data-seq-kind")).toBe("sync");
        expect(svg.querySelector('[data-seq-message="sm-6"]')?.getAttribute("data-seq-kind")).toBe("async");
        expect(svg.querySelector('[data-seq-message="sm-3"]')?.getAttribute("data-seq-kind")).toBe("reply");
        expect(svg.querySelector('[data-seq-participant="sp-customer"]')?.textContent).toContain("顾客");
        expect(svg.querySelector('[data-seq-label="sm-1"]')?.textContent).toContain("placeOrder(items)");
        expect(svg.querySelector('[data-seq-note="sn-1"]')?.textContent).toContain("校验库存后发起支付");
    });

    it("is interactive: lifeline hit bands exist, no context menu; 重置布局 is disabled and keeps its title; canvas hint carries the 0.13.0 wording", async () => {
        const { container } = await mountSeq();
        const svg = await svgWithMock(container);
        // 0.13.0 §26.3: transparent 12px lifeline hit bands + no ＋ link handles / no context menu (§26.5).
        expect(svg.querySelectorAll("[data-seq-lifeline-hit]")).toHaveLength(4);
        expect(svg.querySelector("[data-uc-lnk-hit], [data-lnk-hit], .uml-lnk-dot")).toBeNull();
        const reset = container.querySelector("#uml-reset-layout") as HTMLButtonElement;
        expect(reset.disabled).toBe(true);
        // title keeps the class-view wording (unchanged by the sequence view)
        expect(reset.title).toBe(zhMessages.resetLayoutTitle);
        // hint text = seqCanvasHint (0.13.0 interactive wording); title = seqCanvasHintTitle
        expect(container.querySelector(".uml-cap-hint")?.textContent).toBe(zhMessages.seqCanvasHint);
        expect(container.querySelector(".uml-cap-hint")?.textContent).toContain("拖生命线到另一条生命线新建消息");
        expect(container.querySelector(".uml-cap-hint")?.getAttribute("title")).toBe(zhMessages.seqCanvasHintTitle);
        expect(container.querySelector(".uml-cap-hint")?.getAttribute("title")).toContain("画布拖拽联线 + 录入式编辑 + 自动排版");
        expect(container.querySelector(".uml-cap-hint")?.getAttribute("title")).not.toContain("首版不做组合片段、画布自由拖拽");
        // right click never opens a menu
        await fireEvent.contextMenu(svg);
        expect(queryByTestId(container, "kind-menu")).toBeNull();
    });

    it("clicking a participant / message (incl. its label) / note selects it and opens the matching form; blank clears the selection", async () => {
        const { container } = await mountSeq();
        const svg = await svgWithMock(container);
        await fireEvent.pointerDown(svg.querySelector('[data-seq-participant="sp-order"]') as Element, { button: 0 });
        await waitFor(() => expect(formPill(container)).toBe("参与者"));
        expect(formTitle(container)).toBe("订单服务");
        await fireEvent.pointerDown(svg.querySelector('[data-seq-message="sm-2"]') as Element, { button: 0 });
        await waitFor(() => expect(formPill(container)).toBe("消息"));
        expect((formEl(container).querySelector('input[data-bind="seq.label"]') as HTMLInputElement).value).toBe("reserve(items)");
        expect(formTitle(container)).toContain("订单服务");
        expect(formTitle(container)).toContain("库存服务");
        await fireEvent.pointerDown(svg.querySelector('[data-seq-label="sm-4"]') as Element, { button: 0 });
        await waitFor(() => expect((formEl(container).querySelector('input[data-bind="seq.label"]') as HTMLInputElement).value).toBe("pay(orderId, amount)"));
        expect(formTitle(container)).toContain("支付网关");
        await fireEvent.pointerDown(svg.querySelector('[data-seq-note="sn-2"]') as Element, { button: 0 });
        await waitFor(() => expect(formPill(container)).toBe("注释"));
        await fireEvent.pointerDown(svg, { button: 0 });
        await fireEvent.pointerUp(window, { button: 0 });
        await waitFor(() => expect(formPill(container)).toBe("时序图"));
        expect(formTitle(container)).toBe("下单流程");
    });

    it("zoom / fit / fullscreen / pane toggles work in the sequence view", async () => {
        const { container } = await mountSeq();
        await svgWithMock(container);
        await fireEvent.click(container.querySelector("#uml-zoom-in") as HTMLButtonElement);
        await waitFor(() => expect(byTestId(container, "zoom-pct").textContent).toBe("125%"));
        expect(seqSvg(container)?.getAttribute("width")).toBe(String(Math.round(646 * 1.25)));
        await fireEvent.click(container.querySelector("#uml-zoom-pct") as HTMLButtonElement);
        await waitFor(() => expect(byTestId(container, "zoom-pct").textContent).toBe("100%"));
        await fireEvent.click(byTestId(container, "btn-canvas-fs"));
        expect(container.querySelector(".uml-model-panel")?.classList.contains("uml-canvas-fs")).toBe(true);
        await fireEvent.click(byTestId(container, "btn-canvas-fs"));
        await fireEvent.click(byTestId(container, "btn-pane-left"));
        expect(container.querySelector(".uml-model-panel")?.classList.contains("uml-tree-hidden")).toBe(true);
        await fireEvent.click(byTestId(container, "btn-pane-left"));
        await fireEvent.click(byTestId(container, "btn-pane-right"));
        expect(container.querySelector(".uml-model-panel")?.classList.contains("uml-form-hidden")).toBe(true);
    });
});

// ---------------------------------------------------------------------------
// AC-446 / AC-447 / AC-453 / AC-456: right-panel forms
// ---------------------------------------------------------------------------

describe("AC-447 / AC-453 / AC-456 — diagram form, rename, switch, delete confirm", () => {
    it("diagram form: name input (maxlength 40), empty-name red bar, delete confirm with counts", async () => {
        const { container, store } = await mountSeq();
        const input = formEl(container).querySelector('input[data-bind="seq.name"]') as HTMLInputElement;
        expect(input).not.toBeNull();
        expect(input.getAttribute("maxlength")).toBe("40");
        expect(input.value).toBe("下单流程");
        // empty name → red bar (does not block input)
        input.focus();
        await fireEvent.input(input, { target: { value: "" } });
        expect(store.getState().file.model.sequence![0].name).toBe("");
        expect(byTestId(container, "seq-name-error").hidden).toBe(false);
        expect(byTestId(container, "seq-name-error").textContent).toBe("时序图名称不能为空");
        await fireEvent.input(input, { target: { value: "下单 v2" } });
        expect(store.getState().file.model.sequence![0].name).toBe("下单 v2");
        expect(byTestId(container, "seq-name-error").hidden).toBe(true);
        expect(formTitle(container)).toBe("下单 v2");
        // delete → confirm dialog with counts → confirm deletes and clears the diagram
        await fireEvent.click(container.querySelector('[data-act="seq-del-diagram"]') as HTMLElement);
        const dialog = byTestId(container, "confirm-dialog");
        expect(dialog.textContent).toContain("删除时序图");
        expect(dialog.textContent).toContain("删除时序图「下单 v2」？其中的 4 个参与者、7 条消息、2 条注释将一并删除。");
        await fireEvent.click(byTestId(container, "confirm-cancel"));
        expect(store.getState().file.model.sequence).toHaveLength(1);
        await fireEvent.click(container.querySelector('[data-act="seq-del-diagram"]') as HTMLElement);
        await fireEvent.click(byTestId(container, "confirm-ok"));
        expect(store.getState().file.model.sequence).toBeUndefined();
        expect(toastOf(container)).toBe("已删除时序图");
        expect(byTestId(container, "seq-empty-state")).not.toBeNull();
    });

    it("more than one diagram → switch dropdown; deleting the active diagram falls back to the first or null", async () => {
        const model = seqModel();
        model.sequence!.push({ id: "sd-2", name: "退款流程", participants: [], messages: [] });
        const { container, store } = await mountSeq(model);
        const switcher = formEl(container).querySelector('select[data-bind-change="seq.activeId"]') as HTMLSelectElement;
        expect(switcher).not.toBeNull();
        expect(Array.from(switcher.options).map((o) => o.textContent)).toEqual(["下单流程", "退款流程"]);
        await fireEvent.change(switcher, { target: { value: "sd-2" } });
        await waitFor(() => expect(formTitle(container)).toBe("退款流程"));
        expect(byTestId(container, "tree-sd-sd-2").classList.contains("on")).toBe(true);
        // delete sd-2 → active falls back to the first diagram
        await fireEvent.click(container.querySelector('[data-act="seq-del-diagram"]') as HTMLElement);
        await fireEvent.click(byTestId(container, "confirm-ok"));
        expect(store.getState().file.model.sequence).toHaveLength(1);
        await waitFor(() => expect(formTitle(container)).toBe("下单流程"));
        expect(byTestId(container, "tree-sd-sd-order").classList.contains("on")).toBe(true);
    });
});

describe("AC-447 / AC-449 — participant form, reference dropdown, rename follow", () => {
    it("participant name ≤ 40 with empty-name red bar; free name editing commits through store.update", async () => {
        const { container, store } = await mountSeq();
        await fireEvent.click(container.querySelector('.uml-tree [data-testid="tree-seq-participant-sp-order"]') as HTMLElement);
        await waitFor(() => expect(formPill(container)).toBe("参与者"));
        const input = formEl(container).querySelector('input[data-bind="seq.participantName"]') as HTMLInputElement;
        expect(input.getAttribute("maxlength")).toBe("40");
        expect(input.value).toBe("订单服务");
        input.focus();
        await fireEvent.input(input, { target: { value: "" } });
        expect(byTestId(container, "seq-participant-name-error").hidden).toBe(false);
        expect(byTestId(container, "seq-participant-name-error").textContent).toBe("参与者名称不能为空");
        await fireEvent.input(input, { target: { value: "订单中心" } });
        expect(store.getState().file.model.sequence![0].participants[1].name).toBe("订单中心");
        expect(byTestId(container, "seq-participant-name-error").hidden).toBe(true);
        // stats: 订单服务 takes part in all 7 sample messages
        expect(formEl(container).textContent).toContain("参与 7 条消息");
    });

    it("reference dropdown groups class diagram classes / interfaces and use case diagram use cases (no actors)", async () => {
        const { container } = await mountSeq();
        await fireEvent.click(container.querySelector('.uml-tree [data-testid="tree-seq-participant-sp-order"]') as HTMLElement);
        const select = formEl(container).querySelector('select[data-testid="seq-ref-select"]') as HTMLSelectElement;
        expect(select).not.toBeNull();
        expect(select.options[0].textContent).toBe("不引用（独立新建）");
        expect(select.options[0].value).toBe("");
        const groups = Array.from(select.querySelectorAll("optgroup")).map((g) => g.getAttribute("label"));
        expect(groups).toEqual(["类图 · 类 / 接口", "用例图 · 用例"]);
        const options = Array.from(select.querySelectorAll("option")).map((o) => o.textContent ?? "");
        expect(options.some((t) => t.includes("订单 Order"))).toBe(true);
        expect(options.some((t) => t.includes("支付渠道 PaymentChannel"))).toBe(true);
        expect(options.some((t) => t.includes("下单"))).toBe(true);
        // no actor options (ac-* ids never appear)
        expect(Array.from(select.querySelectorAll("option")).some((o) => o.value.startsWith("actor:"))).toBe(false);
        expect(Array.from(select.querySelectorAll<HTMLOptionElement>("optgroup option")).every((o) => /^(classifier|usecase):/.test(o.value))).toBe(true);
    });

    it("binding a reference makes the name input read-only, syncs the snapshot and follows renames in the class diagram", async () => {
        const { container, store } = await mountSeq();
        await fireEvent.click(container.querySelector('.uml-tree [data-testid="tree-seq-participant-sp-order"]') as HTMLElement);
        const select = formEl(container).querySelector('select[data-testid="seq-ref-select"]') as HTMLSelectElement;
        await fireEvent.change(select, { target: { value: "classifier:n-order" } });
        await waitFor(() => expect(store.getState().file.model.sequence![0].participants[1].ref).toEqual({ kind: "classifier", id: "n-order" }));
        expect(store.getState().file.model.sequence![0].participants[1].name).toBe("订单 Order");
        const follow = formEl(container).querySelector('input[data-bind="seq.participantName"]') as HTMLInputElement;
        expect(follow.readOnly).toBe(true);
        expect(follow.value).toBe("订单 Order");
        expect(formEl(container).textContent).toContain("跟随被引用对象");
        expect(formEl(container).textContent).toContain("显示名实时取被引用类「订单 Order」的当前名称");
        expect(seqSvg(container)?.querySelector('[data-seq-participant="sp-order"]')?.textContent).toContain("订单 Order");
        // rename the target in the class diagram → the sequence view follows live (no write-back needed)
        await fireEvent.click(byTestId(container, "view-tab-class"));
        await fireEvent.click(container.querySelector('.uml-tree [data-sel="classifier:n-order"]') as HTMLElement);
        const nameInput = formEl(container).querySelector('input[data-bind="node.name"]') as HTMLInputElement;
        await fireEvent.input(nameInput, { target: { value: "订单 OrderV2" } });
        await fireEvent.click(byTestId(container, "view-tab-sequence"));
        await waitFor(() => expect(seqSvg(container)?.querySelector('[data-seq-participant="sp-order"]')?.textContent).toContain("订单 OrderV2"));
        expect(store.getState().file.model.sequence![0].participants[1].name).toBe("订单 Order"); // snapshot untouched
        // clearing the reference keeps the current display name as snapshot and unlocks the input
        await fireEvent.click(container.querySelector('.uml-tree [data-testid="tree-seq-participant-sp-order"]') as HTMLElement);
        const select2 = formEl(container).querySelector('select[data-testid="seq-ref-select"]') as HTMLSelectElement;
        await fireEvent.change(select2, { target: { value: "" } });
        await waitFor(() => expect(store.getState().file.model.sequence![0].participants[1].ref).toBeUndefined());
        expect(store.getState().file.model.sequence![0].participants[1].name).toBe("订单 OrderV2");
        expect((formEl(container).querySelector('input[data-bind="seq.participantName"]') as HTMLInputElement).readOnly).toBe(false);
    });

    it("binding a use case reference shows the 用例 kind in the follow hint; deleting the referenced object clears the ref and keeps the snapshot", async () => {
        const { container, store } = await mountSeq();
        await fireEvent.click(container.querySelector('.uml-tree [data-testid="tree-seq-participant-sp-stock"]') as HTMLElement);
        const select = formEl(container).querySelector('select[data-testid="seq-ref-select"]') as HTMLSelectElement;
        await fireEvent.change(select, { target: { value: "usecase:uc-order" } });
        await waitFor(() => expect(store.getState().file.model.sequence![0].participants[2].ref).toEqual({ kind: "usecase", id: "uc-order" }));
        expect(formEl(container).textContent).toContain("被引用用例「下单」");
        // delete the referenced use case in the use case view
        await fireEvent.click(byTestId(container, "view-tab-usecase"));
        await fireEvent.click(container.querySelector('.uml-tree [data-uc-sel="usecase:uc-order"]') as HTMLElement);
        await fireEvent.click(formEl(container).querySelector('[data-act="uc-del-usecase"]') as HTMLElement);
        await fireEvent.click(byTestId(container, "confirm-ok"));
        expect(store.getState().file.model.sequence![0].participants[2].ref).toBeUndefined();
        expect(store.getState().file.model.sequence![0].participants[2].name).toBe("下单");
        expect(store.getState().file.model.useCase!.useCases.some((u) => u.id === "uc-order")).toBe(false);
    });

    it("participant ← 左移 / 右移 → reorder the participant array", async () => {
        const { container, store } = await mountSeq();
        await fireEvent.click(container.querySelector('.uml-tree [data-testid="tree-seq-participant-sp-order"]') as HTMLElement);
        await fireEvent.click(formEl(container).querySelector('[data-act="seq-part-left"]') as HTMLElement);
        expect(store.getState().file.model.sequence![0].participants.map((p) => p.id)).toEqual(["sp-order", "sp-customer", "sp-stock", "sp-pay"]);
        await fireEvent.click(formEl(container).querySelector('[data-act="seq-part-right"]') as HTMLElement);
        expect(store.getState().file.model.sequence![0].participants.map((p) => p.id)).toEqual(["sp-customer", "sp-order", "sp-stock", "sp-pay"]);
    });

    it("delete participant: confirm with message impact + notes sentence, confirm cascades messages and re-anchors notes", async () => {
        const { container, store } = await mountSeq();
        await fireEvent.click(container.querySelector('.uml-tree [data-testid="tree-seq-participant-sp-order"]') as HTMLElement);
        await fireEvent.click(formEl(container).querySelector('[data-act="seq-del-participant"]') as HTMLElement);
        const dialog = byTestId(container, "confirm-dialog");
        expect(dialog.textContent).toContain("删除参与者");
        expect(dialog.textContent).toContain("删除参与者「订单服务」？");
        expect(dialog.textContent).toContain("与它相关的 7 条消息将一并删除，2 条注释将改为挂在图顶部。");
        await fireEvent.click(byTestId(container, "confirm-ok"));
        const diag = store.getState().file.model.sequence![0];
        expect(diag.participants.map((p) => p.id)).toEqual(["sp-customer", "sp-stock", "sp-pay"]);
        // 订单服务 takes part in all 7 sample messages → every message cascades away
        expect(diag.messages).toEqual([]);
        expect(diag.notes!.map((n) => n.messageId)).toEqual([null, null]);
        expect(toastOf(container)).toBe("已删除参与者");
        expect(formPill(container)).toBe("时序图");
    });

    it("delete participant without messages shows no impact sentence", async () => {
        const model: Model = {
            name: "m",
            packages: [],
            classifiers: [],
            relations: [],
            sequence: [{ id: "sd-1", name: "图", participants: [{ id: "sp-a", name: "甲" }, { id: "sp-b", name: "乙" }], messages: [] }]
        };
        const { container, store } = await mountPanel({ model });
        await fireEvent.click(byTestId(container, "view-tab-sequence"));
        await fireEvent.click(container.querySelector('.uml-tree [data-testid="tree-seq-participant-sp-a"]') as HTMLElement);
        await fireEvent.click(formEl(container).querySelector('[data-act="seq-del-participant"]') as HTMLElement);
        const dialog = byTestId(container, "confirm-dialog");
        expect(dialog.querySelectorAll('[data-testid="confirm-line"]')).toHaveLength(1);
        expect(dialog.textContent).not.toContain("与它相关的");
        await fireEvent.click(byTestId(container, "confirm-ok"));
        expect(store.getState().file.model.sequence![0].participants.map((p) => p.id)).toEqual(["sp-b"]);
    });
});

describe("AC-453 / AC-454 / AC-456 — message form: kind, endpoints, reply self-guards, label, move, notes", () => {
    async function selectMessage(container: HTMLElement, id: string): Promise<void> {
        await fireEvent.click(byTestId(container, `tree-seq-message-${id}`));
        await waitFor(() => expect(formPill(container)).toBe("消息"));
    }

    it("message form: kind select (3 options + description), from / to selects, label maxlength 60 with red bar", async () => {
        const { container, store } = await mountSeq();
        await selectMessage(container, "sm-1");
        const form = formEl(container);
        const kind = form.querySelector('select[data-bind-change="seq.kind"]') as HTMLSelectElement;
        expect(Array.from(kind.options).map((o) => o.value)).toEqual(["sync", "async", "reply"]);
        expect(kind.options[0].textContent).toBe("同步调用 — 实线 + 实心三角箭头");
        expect(form.textContent).toContain("调用方 → 接收方：实线 + 实心三角箭头；在接收方开启一层激活条（收到对应返回时结束）。");
        const from = form.querySelector('select[data-bind-change="seq.from"]') as HTMLSelectElement;
        const to = form.querySelector('select[data-bind-change="seq.to"]') as HTMLSelectElement;
        expect(from.value).toBe("sp-customer");
        expect(to.value).toBe("sp-order");
        expect(Array.from(from.options).map((o) => o.textContent)).toEqual(["顾客", "订单服务", "库存服务", "支付网关"]);
        const label = form.querySelector('input[data-bind="seq.label"]') as HTMLInputElement;
        expect(label.getAttribute("maxlength")).toBe("60");
        label.focus();
        await fireEvent.input(label, { target: { value: "" } });
        expect(byTestId(container, "seq-msg-label-error").hidden).toBe(false);
        expect(byTestId(container, "seq-msg-label-error").textContent).toBe("消息文字不能为空");
        await fireEvent.input(label, { target: { value: "placeOrder(items, coupon)" } });
        expect(store.getState().file.model.sequence![0].messages[0].label).toBe("placeOrder(items, coupon)");
        expect(byTestId(container, "seq-msg-label-error").hidden).toBe(true);
        expect(seqSvg(container)?.querySelector('[data-seq-label="sm-1"]')?.textContent).toContain("placeOrder(items, coupon)");
    });

    it("self-call message shows the self-call option label; changing a self-call to reply is rejected with a toast and restored", async () => {
        const { container, store } = await mountSeq();
        await selectMessage(container, "sm-6");
        const form = formEl(container);
        const to = form.querySelector('select[data-bind-change="seq.to"]') as HTMLSelectElement;
        expect(Array.from(to.options).some((o) => o.textContent === "订单服务（自调用）")).toBe(true);
        const kind = form.querySelector('select[data-bind-change="seq.kind"]') as HTMLSelectElement;
        expect(kind.value).toBe("async");
        await fireEvent.change(kind, { target: { value: "reply" } });
        expect(toastOf(container)).toBe("返回消息不能发给自己：请先改发送方或接收方");
        expect(store.getState().file.model.sequence![0].messages.find((m) => m.id === "sm-6")!.kind).toBe("async");
        expect((formEl(container).querySelector('select[data-bind-change="seq.kind"]') as HTMLSelectElement).value).toBe("async");
    });

    it("changing a reply's sender or receiver to the other endpoint is rejected with the reply-self-same toast and restored", async () => {
        const { container, store } = await mountSeq();
        await selectMessage(container, "sm-3"); // reply sp-stock → sp-order
        let form = formEl(container);
        let from = form.querySelector('select[data-bind-change="seq.from"]') as HTMLSelectElement;
        // reply: the receiver options exclude the sender
        expect(Array.from(form.querySelector('select[data-bind-change="seq.to"]')!.querySelectorAll("option")).map((o) => o.value)).not.toContain("sp-stock");
        await fireEvent.change(from, { target: { value: "sp-order" } });
        expect(toastOf(container)).toBe("返回消息不能发给自己：发送方与接收方不能相同");
        const msg = store.getState().file.model.sequence![0].messages.find((m) => m.id === "sm-3")!;
        expect(msg.fromId).toBe("sp-stock");
        expect(msg.toId).toBe("sp-order");
        // a hover/change to a valid participant succeeds
        form = formEl(container);
        from = form.querySelector('select[data-bind-change="seq.from"]') as HTMLSelectElement;
        await fireEvent.change(from, { target: { value: "sp-pay" } });
        await waitFor(() => expect(store.getState().file.model.sequence![0].messages.find((m) => m.id === "sm-3")!.fromId).toBe("sp-pay"));
    });

    it("message ↑ 上移 / ↓ 下移 reorder the messages array", async () => {
        const { container, store } = await mountSeq();
        await selectMessage(container, "sm-2");
        await fireEvent.click(formEl(container).querySelector('[data-act="seq-msg-up"]') as HTMLElement);
        expect(store.getState().file.model.sequence![0].messages.map((m) => m.id).slice(0, 3)).toEqual(["sm-2", "sm-1", "sm-3"]);
        await fireEvent.click(formEl(container).querySelector('[data-act="seq-msg-down"]') as HTMLElement);
        expect(store.getState().file.model.sequence![0].messages.map((m) => m.id).slice(0, 3)).toEqual(["sm-1", "sm-2", "sm-3"]);
    });

    it("delete message confirm shows the label; a note + 在其后加注释 creates a note anchored to that message", async () => {
        const { container, store } = await mountSeq();
        await selectMessage(container, "sm-4");
        await fireEvent.click(formEl(container).querySelector('[data-act="seq-del-message"]') as HTMLElement);
        expect(byTestId(container, "confirm-dialog").textContent).toContain("删除消息「pay(orderId, amount)」？");
        await fireEvent.click(byTestId(container, "confirm-cancel"));
        // add note after this message
        await fireEvent.click(formEl(container).querySelector('[data-act="seq-add-note-here"]') as HTMLElement);
        const diag = store.getState().file.model.sequence![0];
        expect(diag.notes).toHaveLength(3);
        expect(diag.notes![2]).toMatchObject({ text: "新注释", messageId: "sm-4" });
        expect(toastOf(container)).toBe("已新建注释");
        await waitFor(() => expect(formPill(container)).toBe("注释"));
        // delete message → confirm
        await selectMessage(container, "sm-4");
        await fireEvent.click(formEl(container).querySelector('[data-act="seq-del-message"]') as HTMLElement);
        await fireEvent.click(byTestId(container, "confirm-ok"));
        expect(store.getState().file.model.sequence![0].messages.some((m) => m.id === "sm-4")).toBe(false);
        expect(store.getState().file.model.sequence![0].notes!.find((n) => n.text === "新注释")!.messageId).toBeNull();
        expect(toastOf(container)).toBe("已删除消息");
    });

    it("note form: textarea maxlength 200 with red bar, anchor select (top + messages), delete without confirm", async () => {
        const { container, store } = await mountSeq();
        await fireEvent.click(container.querySelector('.uml-tree [data-testid="tree-seq-note-sn-1"]') as HTMLElement);
        await waitFor(() => expect(formPill(container)).toBe("注释"));
        const form = formEl(container);
        const textarea = form.querySelector('textarea[data-bind="seq.noteText"]') as HTMLTextAreaElement;
        expect(textarea.getAttribute("maxlength")).toBe("200");
        expect(textarea.value).toBe("校验库存后发起支付");
        const anchor = form.querySelector('select[data-bind-change="seq.noteAnchor"]') as HTMLSelectElement;
        expect(anchor.value).toBe("sm-3");
        expect(Array.from(anchor.options).map((o) => o.value)).toEqual(["", "sm-1", "sm-2", "sm-3", "sm-4", "sm-5", "sm-6", "sm-7"]);
        expect(anchor.options[0].textContent).toBe("（顶部 · 第一条消息之前）");
        await fireEvent.change(anchor, { target: { value: "" } });
        await waitFor(() => expect(store.getState().file.model.sequence![0].notes!.find((n) => n.id === "sn-1")!.messageId).toBeNull());
        textarea.focus();
        await fireEvent.input(textarea, { target: { value: "" } });
        expect(byTestId(container, "seq-note-text-error").hidden).toBe(false);
        // empty text does not overwrite the stored text (normalized empty is not persisted)
        expect(store.getState().file.model.sequence![0].notes!.find((n) => n.id === "sn-1")!.text).toBe("校验库存后发起支付");
        await fireEvent.input(textarea, { target: { value: "新文本" } });
        expect(store.getState().file.model.sequence![0].notes!.find((n) => n.id === "sn-1")!.text).toBe("新文本");
        // delete note: no confirmation
        await fireEvent.click(formEl(container).querySelector('[data-act="seq-del-note"]') as HTMLElement);
        expect(queryByTestId(container, "confirm-dialog")).toBeNull();
        expect(store.getState().file.model.sequence![0].notes!.map((n) => n.id)).toEqual(["sn-2"]);
        expect(toastOf(container)).toBe("已删除注释");
        expect(formPill(container)).toBe("时序图");
    });
});

// ---------------------------------------------------------------------------
// AC-454: Delete / Backspace shortcut
// ---------------------------------------------------------------------------

describe("AC-454 — Delete / Backspace deletes the selected sequence object like the right-panel buttons", () => {
    it("note deletes immediately; participant / message open their confirm; guarded in inputs / dialogs", async () => {
        const { container, store } = await mountSeq();
        await assertPanelFocused(container);
        await fireEvent.click(container.querySelector('.uml-tree [data-testid="tree-seq-note-sn-2"]') as HTMLElement);
        await waitFor(() => expect(formPill(container)).toBe("注释"));
        const ev = await pressCombo(container, { key: "Delete" });
        expect(ev.defaultPrevented).toBe(true);
        expect(store.getState().file.model.sequence![0].notes!.some((n) => n.id === "sn-2")).toBe(false);
        expect(toastOf(container)).toBe("已删除注释");
        // message → confirm dialog
        await fireEvent.click(container.querySelector('.uml-tree [data-testid="tree-seq-message-sm-1"]') as HTMLElement);
        await waitFor(() => expect(formPill(container)).toBe("消息"));
        const ev2 = await pressCombo(container, { key: "Backspace" });
        expect(ev2.defaultPrevented).toBe(true);
        expect(byTestId(container, "confirm-dialog").textContent).toContain("删除消息「placeOrder(items)」？");
        // while the dialog is open Delete does nothing more
        const ev3 = await pressCombo(container, { key: "Delete" });
        expect(ev3.defaultPrevented).toBe(false);
        await fireEvent.click(byTestId(container, "confirm-cancel"));
        expect(store.getState().file.model.sequence![0].messages).toHaveLength(7);
        // typable inputs never trigger the shortcut
        await fireEvent.click(container.querySelector('.uml-tree [data-testid="tree-seq-message-sm-1"]') as HTMLElement);
        const input = formEl(container).querySelector('input[data-bind="seq.label"]') as HTMLInputElement;
        input.focus();
        const ev4 = await pressCombo(container, { key: "Delete" });
        expect(ev4.defaultPrevented).toBe(false);
        expect(queryByTestId(container, "confirm-dialog")).toBeNull();
        expect(store.getState().file.model.sequence![0].messages).toHaveLength(7);
        // modified keys never trigger
        input.blur();
        await assertPanelFocused(container);
        await fireEvent.click(container.querySelector('.uml-tree [data-testid="tree-seq-message-sm-1"]') as HTMLElement);
        const ev5 = await pressCombo(container, { key: "Delete", shiftKey: true });
        expect(ev5.defaultPrevented).toBe(false);
        expect(queryByTestId(container, "confirm-dialog")).toBeNull();
    });

    it("Delete on a selected diagram opens the diagram delete confirm", async () => {
        const { container, store } = await mountSeq();
        await assertPanelFocused(container);
        await fireEvent.click(svgSvgPlaceholder(container));
        // diagram is selected by default (no object selected)
        const ev = await pressCombo(container, { key: "Delete" });
        expect(ev.defaultPrevented).toBe(true);
        expect(byTestId(container, "confirm-dialog").textContent).toContain("删除时序图「下单流程」？");
        await fireEvent.click(byTestId(container, "confirm-ok"));
        expect(store.getState().file.model.sequence).toBeUndefined();
    });
});

/** Select the diagram form by clicking the diagram row in the tree. */
function svgSvgPlaceholder(container: HTMLElement): HTMLElement {
    return byTestId(container, "tree-sd-sd-order");
}

// ---------------------------------------------------------------------------
// AC-430: undo / redo snapshot with seqSelection + activeSeqId
// ---------------------------------------------------------------------------

describe("AC-430 — undo / redo restores sequence selection + activeSeqId, never switches the tab", () => {
    it("Ctrl+Z / Ctrl+Shift+Z undo a sequence edit, restore selection and keep the sequence view", async () => {
        const { container, store } = await mountSeq();
        await assertPanelFocused(container);
        await fireEvent.click(container.querySelector('.uml-tree [data-testid="tree-seq-participant-sp-order"]') as HTMLElement);
        await waitFor(() => expect(formTitle(container)).toBe("订单服务"));
        const model0 = structuredClone(store.getState().file.model);
        const input = formEl(container).querySelector('input[data-bind="seq.participantName"]') as HTMLInputElement;
        input.focus();
        await fireEvent.input(input, { target: { value: "订单中心" } });
        input.blur();
        expect(store.getState().file.model.sequence![0].participants[1].name).toBe("订单中心");
        // undo
        const undo = await pressCombo(container, { key: "z", ctrlKey: true, cancelable: true });
        expect(undo.defaultPrevented).toBe(true);
        await waitFor(() => expect(store.getState().file.model).toEqual(model0));
        expect(byTestId(container, "view-tab-sequence").getAttribute("aria-selected")).toBe("true");
        expect(formTitle(container)).toBe("订单服务");
        // redo
        const redo = await pressCombo(container, { key: "z", ctrlKey: true, shiftKey: true, cancelable: true });
        expect(redo.defaultPrevented).toBe(true);
        await waitFor(() => expect(store.getState().file.model.sequence![0].participants[1].name).toBe("订单中心"));
        expect(byTestId(container, "view-tab-sequence").getAttribute("aria-selected")).toBe("true");
    });

    it("after undo deletes a selected object the selection becomes null; deleting a diagram and undoing restores activeSeqId", async () => {
        const { container, store } = await mountSeq();
        await assertPanelFocused(container);
        await fireEvent.click(container.querySelector('.uml-tree [data-testid="tree-seq-message-sm-1"]') as HTMLElement);
        await waitFor(() => expect(formPill(container)).toBe("消息"));
        const ev = await pressCombo(container, { key: "Delete" });
        expect(ev.defaultPrevented).toBe(true);
        await fireEvent.click(byTestId(container, "confirm-ok"));
        await waitFor(() => expect(store.getState().file.model.sequence![0].messages.some((m) => m.id === "sm-1")).toBe(false));
        expect(formPill(container)).toBe("时序图");
        // undo → message is back and the pre-delete snapshot (selection = sm-1) is restored
        await pressCombo(container, { key: "z", ctrlKey: true });
        await waitFor(() => expect(store.getState().file.model.sequence![0].messages.some((m) => m.id === "sm-1")).toBe(true));
        expect(formPill(container)).toBe("消息");
        // select the diagram row (diagram form), then delete the diagram itself and undo: activeSeqId comes back
        await fireEvent.click(byTestId(container, "tree-sd-sd-order"));
        await waitFor(() => expect(formPill(container)).toBe("时序图"));
        await fireEvent.click(container.querySelector('[data-act="seq-del-diagram"]') as HTMLElement);
        await fireEvent.click(byTestId(container, "confirm-ok"));
        expect(store.getState().file.model.sequence).toBeUndefined();
        expect(byTestId(container, "seq-empty-state")).not.toBeNull();
        await pressCombo(container, { key: "z", ctrlKey: true });
        await waitFor(() => expect(store.getState().file.model.sequence).toHaveLength(1));
        expect(seqSvg(container)).not.toBeNull();
        expect(byTestId(container, "view-tab-sequence").getAttribute("aria-selected")).toBe("true");
    });

    it("undoing a second-diagram edit while the first diagram is active keeps the active diagram valid", async () => {
        const model = seqModel();
        model.sequence!.push({ id: "sd-2", name: "退款流程", participants: [{ id: "sp-r", name: "退款" }], messages: [] });
        const { container, store } = await mountSeq(model);
        await assertPanelFocused(container);
        // edit in sd-2
        await fireEvent.click(byTestId(container, "tree-sd-sd-2"));
        await waitFor(() => expect(formTitle(container)).toBe("退款流程"));
        await fireEvent.click(container.querySelector('.uml-tree [data-testid="tree-seq-participant-sp-r"]') as HTMLElement);
        const input = formEl(container).querySelector('input[data-bind="seq.participantName"]') as HTMLInputElement;
        input.focus();
        await fireEvent.input(input, { target: { value: "退款2" } });
        input.blur();
        // switch to sd-1 then undo: the snapshot restores sd-2 as active with the participant selected
        await fireEvent.click(byTestId(container, "tree-sd-sd-order"));
        await waitFor(() => expect(formTitle(container)).toBe("下单流程"));
        await pressCombo(container, { key: "z", ctrlKey: true });
        await waitFor(() => expect(store.getState().file.model.sequence![1].participants[0].name).toBe("退款"));
        expect(byTestId(container, "view-tab-sequence").getAttribute("aria-selected")).toBe("true");
        expect(formTitle(container)).toBe("退款");
    });
});

// ---------------------------------------------------------------------------
// AC-445: locateIssue sequence branch
// ---------------------------------------------------------------------------

describe("AC-445 — export gate locates sequence issues (switch tab, activeSeqId, select object)", () => {
    it("empty message label in the second diagram → switches to the sequence view, activates that diagram, selects the message", async () => {
        const model = seqModel();
        model.sequence![0].messages[0].label = ""; // first issue in order: sd-order / sm-1
        model.sequence!.push({ id: "sd-2", name: "退款流程", participants: [{ id: "sp-r", name: "退款" }], messages: [] });
        const { container } = await mountPanel({ model });
        await fireEvent.click(container.querySelector("#uml-btn-export") as HTMLButtonElement);
        await waitFor(() => expect(toastOf(container)).toBe("无法导出：消息文字不能为空"));
        expect(queryByTestId(container, "export-dialog")).toBeNull();
        expect(byTestId(container, "view-tab-sequence").getAttribute("aria-selected")).toBe("true");
        expect(formPill(container)).toBe("消息");
        expect((formEl(container).querySelector('input[data-bind="seq.label"]') as HTMLInputElement).value).toBe("");
        expect(byTestId(container, "tree-seq-message-sm-1").classList.contains("on")).toBe(true);
    });

    it("empty diagram name issue locates the diagram form; participant name issue locates the participant", async () => {
        const model = seqModel();
        model.sequence![0].participants[1].name = " ";
        const { container } = await mountPanel({ model });
        await fireEvent.click(container.querySelector("#uml-btn-export") as HTMLButtonElement);
        await waitFor(() => expect(toastOf(container)).toBe("无法导出：参与者名称不能为空"));
        expect(byTestId(container, "view-tab-sequence").getAttribute("aria-selected")).toBe("true");
        expect(formPill(container)).toBe("参与者");
        expect(formTitle(container)).toBe("未命名参与者");
        // diagram name issue
        const m2 = seqModel();
        m2.sequence![0].name = "  ";
        const second = await mountPanel({ model: m2 });
        await fireEvent.click(second.container.querySelector("#uml-btn-export") as HTMLButtonElement);
        await waitFor(() => expect(toastOf(second.container)).toBe("无法导出：时序图名称不能为空"));
        expect(byTestId(second.container, "view-tab-sequence").getAttribute("aria-selected")).toBe("true");
        expect(formPill(second.container)).toBe("时序图");
        expect(formTitle(second.container)).toBe("未命名时序图");
        // message endpoint issue (constructed in memory: normalize drops dangling endpoints on load,
        // so the bad endpoint is written through store.update after mounting)
        const third = await mountPanel({ model: seqModel() });
        (third.store as unknown as { update: (fn: (m: Model) => void) => void }).update((m) => {
            m.sequence![0].messages[0].toId = "sp-missing";
        });
        await fireEvent.click(third.container.querySelector("#uml-btn-export") as HTMLButtonElement);
        await waitFor(() => expect(toastOf(third.container)).toBe("无法导出：消息的发送方 / 接收方不存在"));
        expect(byTestId(third.container, "view-tab-sequence").getAttribute("aria-selected")).toBe("true");
        expect(formPill(third.container)).toBe("消息");
    });
});

// ---------------------------------------------------------------------------
// AC-423 / AC-455: clear model + load sample
// ---------------------------------------------------------------------------

describe("AC-423 / AC-455 — 清空模型 clears all three diagrams; 加载示例 loads class + use case + sequence", () => {
    it("清空模型 confirm mentions 时序图：全部时序图 and clears sequence + view selection", async () => {
        const { container, store } = await mountSeq();
        await fireEvent.click(container.querySelector('.uml-tree [data-testid="tree-seq-participant-sp-order"]') as HTMLElement);
        await fireEvent.click(byTestId(container, "view-tab-sequence"));
        // open the clear confirm from the right-panel model info (re-select nothing → click the class tab's model info form)
        await fireEvent.click(byTestId(container, "view-tab-class"));
        await fireEvent.click(container.querySelector('[data-act="clear-model"]') as HTMLElement);
        expect(byTestId(container, "confirm-line")?.textContent).toContain("时序图：全部时序图");
        await fireEvent.click(byTestId(container, "confirm-ok"));
        const model = store.getState().file.model;
        expect(model.sequence).toBeUndefined();
        expect(model.classifiers).toHaveLength(0);
        expect(model.useCase).toBeUndefined();
        await fireEvent.click(byTestId(container, "view-tab-sequence"));
        expect(byTestId(container, "seq-empty-state")).not.toBeNull();
        // all three diagrams empty → the left tree shows the fully-empty hint that mentions 「＋ 时序图」
        expect(byTestId(container, "tree-empty").textContent).toContain("＋ 时序图");
    });

    it("加载示例 merges createFullSampleModel() into a non-empty model: class + use case + sequence appended, one undo step, count toast", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        const before = structuredClone(store.getState().file.model);
        await fireEvent.click(container.querySelector("#uml-btn-sample") as HTMLElement);
        expect(byTestId(container, "confirm-dialog").textContent).toContain("将把示例模型作为新内容并入当前工程");
        await fireEvent.click(byTestId(container, "confirm-ok"));
        const model = store.getState().file.model;
        // 0.13.0 §26.2: existing class content is kept; the sample is merged (suffixes on name clashes).
        expect(model.packages.map((p) => p.name)).toEqual(["订单", "商品", "支付", "订单 2", "商品 2", "支付 2"]);
        expect(model.sequence).toHaveLength(1);
        expect(model.sequence![0].name).toBe("下单流程");
        expect(model.sequence![0].participants.map((p) => p.name)).toEqual(["顾客", "订单服务", "库存服务", "支付网关"]);
        expect(model.sequence![0].messages).toHaveLength(7);
        expect(model.sequence![0].notes).toHaveLength(2);
        expect(toastOf(container)).toBe("已并入示例（新增 3 个限界上下文、6 个类 / 接口、5 条关系、13 个用例图元素、1 张时序图；已有图形未改动）");
        await fireEvent.click(byTestId(container, "view-tab-sequence"));
        expect(byTestId(container, "tree-counts").textContent).toBe("1 张时序图 · 4 参与者 · 7 消息");
        expect(seqSvg(container)).not.toBeNull();
        expect(formPill(container)).toBe("时序图");
        expect(formTitle(container)).toBe("下单流程");
        // AC-477: one Ctrl+Z restores the pre-merge model.
        expect(store.undo()).toBe(true);
        expect(store.getState().file.model).toEqual(before);
    });

    it("empty model + 加载示例 loads directly (no confirm) including the sequence sample", async () => {
        const { container, store } = await mountPanel();
        await fireEvent.click(byTestId(container, "empty-sample"));
        expect(store.getState().file.model.sequence).toEqual(createSequenceSample());
        await fireEvent.click(byTestId(container, "view-tab-sequence"));
        expect(byTestId(container, "tree-counts").textContent).toBe("1 张时序图 · 4 参与者 · 7 消息");
    });
});

// ---------------------------------------------------------------------------
// Project copy carries sequence; English chrome
// ---------------------------------------------------------------------------

describe("project copy & English chrome", () => {
    it("copying a project keeps its sequence diagrams", async () => {
        const { container, store } = await mountPanel({ model: createFullSampleModel(), debounceMs: 5 });
        const sourceId = store.getState().activeProjectId;
        // use the switcher's copy action through the store (same path as the menu)
        const result = await (store as unknown as { copyProject: (id: string) => Promise<{ ok: boolean; id?: string }> }).copyProject(sourceId);
        expect(result.ok).toBe(true);
        const projects = store.getState().projects;
        const copy = projects.find((p) => p.id === result.id);
        expect(copy).not.toBeUndefined();
        // switch to the copy and check sequence survives
        await (store as unknown as { switchProject: (id: string) => Promise<{ ok: boolean }> }).switchProject(result.id!);
        await waitFor(() => expect(store.getState().file.model.sequence).toHaveLength(1));
        expect(store.getState().file.model.sequence![0].name).toBe("下单流程");
        void container;
    });

    it("English: sequence view chrome, forms, dropdown labels and toasts are translated", async () => {
        const { container } = await mountSeq(seqModel(), { lang: "en_US" });
        expect(byTestId(container, "view-tab-sequence").textContent).toBe("Sequence Diagram");
        expect(byTestId(container, "btn-add-seq-diagram").textContent).toBe("+ Sequence Diagram");
        expect(byTestId(container, "tree-counts").textContent).toBe("1 sequence diagrams · 4 participants · 7 messages");
        expect(container.querySelector(".uml-cap-hint")?.textContent).toBe(enMessages.seqCanvasHint as string);
        expect(container.querySelector(".uml-cap-hint")?.textContent).toContain("drag a lifeline to another to add a message");
        expect(byTestId(container, "canvas-caption").textContent).toContain("Live preview · Sequence Diagram");
        expect(formEl(container).textContent).toContain("Sequence diagram name *");
        expect(formEl(container).textContent).toContain("Sequence diagram");
        await fireEvent.click(container.querySelector('.uml-tree [data-testid="tree-seq-participant-sp-order"]') as HTMLElement);
        await waitFor(() => expect(formEl(container).textContent).toContain("Name *"));
        const select = formEl(container).querySelector('select[data-testid="seq-ref-select"]') as HTMLSelectElement;
        expect(select.options[0].textContent).toBe("No reference (standalone)");
        expect(Array.from(select.querySelectorAll("optgroup")).map((g) => g.getAttribute("label"))).toEqual(["Class diagram · class / interface", "Use case diagram · use case"]);
        await fireEvent.click(container.querySelector('.uml-tree [data-testid="tree-seq-message-sm-1"]') as HTMLElement);
        await waitFor(() => expect(formEl(container).textContent).toContain("Message kind"));
        expect(formEl(container).textContent).toContain("Sender (from)");
        expect(formEl(container).textContent).toContain("Receiver (to)");
        expect((formEl(container).querySelector('select[data-bind-change="seq.kind"]') as HTMLSelectElement).options[0].textContent).toBe("Synchronous call — solid line + filled triangle");
        void enMessages;
    });
});

// ---------------------------------------------------------------------------
// Extra guards: reply receiver list, sample note buttons, Esc / F2 in sequence view
// ---------------------------------------------------------------------------

describe("extra guards — reply receiver list, form add-note / add-diagram buttons, Esc, F2", () => {
    it("a reply's receiver dropdown excludes its sender (the handler still guards man-made changes)", async () => {
        const { container, store } = await mountSeq();
        await fireEvent.click(byTestId(container, "tree-seq-message-sm-3"));
        await waitFor(() => expect(formPill(container)).toBe("消息"));
        const to = formEl(container).querySelector('select[data-bind-change="seq.to"]') as HTMLSelectElement;
        expect(Array.from(to.options).map((o) => o.value)).toEqual(["sp-customer", "sp-order", "sp-pay"]);
        expect(Array.from(to.options).map((o) => o.textContent)).toEqual(["顾客", "订单服务", "支付网关"]);
        const fromSel = formEl(container).querySelector('select[data-bind-change="seq.from"]') as HTMLSelectElement;
        expect(fromSel.options[3].value).toBe("sp-pay");
        const before = structuredClone(store.getState().file.model.sequence![0].messages.find((m) => m.id === "sm-3"));
        // man-made change to a self-target is rejected and the select reverts
        const from = formEl(container).querySelector('select[data-bind-change="seq.from"]') as HTMLSelectElement;
        from.value = "sp-order";
        await fireEvent.change(from);
        expect(toastOf(container)).toBe("返回消息不能发给自己：发送方与接收方不能相同");
        expect(store.getState().file.model.sequence![0].messages.find((m) => m.id === "sm-3")).toEqual(before);
    });

    it("diagram form buttons: ＋ 注释 creates a top note; ＋ 时序图 creates a second diagram and switches to it", async () => {
        const { container, store } = await mountSeq();
        await fireEvent.click(container.querySelector('[data-act="seq-add-note-form"]') as HTMLElement);
        let diag = store.getState().file.model.sequence![0];
        expect(diag.notes).toHaveLength(3);
        expect(diag.notes![2]).toMatchObject({ text: "新注释", messageId: null });
        expect(toastOf(container)).toBe("已新建注释");
        await waitFor(() => expect(formPill(container)).toBe("注释"));
        // select the diagram row again → ＋ 时序图 in the diagram form
        await fireEvent.click(byTestId(container, "tree-sd-sd-order"));
        await waitFor(() => expect(formPill(container)).toBe("时序图"));
        await fireEvent.click(container.querySelector('[data-act="seq-add-diagram-form"]') as HTMLElement);
        expect(store.getState().file.model.sequence).toHaveLength(2);
        expect(store.getState().file.model.sequence![1].name).toBe("新时序图");
        await waitFor(() => expect(formTitle(container)).toBe("新时序图"));
        expect(toastOf(container)).toBe("已新建时序图");
        // switching back via the diagram select
        const switcher = formEl(container).querySelector('select[data-bind-change="seq.activeId"]') as HTMLSelectElement;
        await fireEvent.change(switcher, { target: { value: "sd-order" } });
        await waitFor(() => expect(formTitle(container)).toBe("下单流程"));
    });

    it("Esc clears the sequence selection; F2 focuses the matching form field", async () => {
        const { container } = await mountSeq();
        await fireEvent.click(byTestId(container, "tree-seq-message-sm-2"));
        await waitFor(() => expect(formPill(container)).toBe("消息"));
        await fireEvent.keyDown(window, { key: "F2" });
        await waitFor(() => expect(document.activeElement).toBe(formEl(container).querySelector('input[data-bind="seq.label"]')));
        expect(byTestId(container, "view-tab-sequence").getAttribute("aria-selected")).toBe("true");
        // blur, then Esc clears the selection (diagram form shown)
        (document.activeElement as HTMLElement).blur();
        await fireEvent.keyDown(window, { key: "Escape" });
        await waitFor(() => expect(formPill(container)).toBe("时序图"));
        expect(formTitle(container)).toBe("下单流程");
        // F2 on a participant focuses its name input
        await fireEvent.click(byTestId(container, "tree-seq-participant-sp-stock"));
        await waitFor(() => expect(formPill(container)).toBe("参与者"));
        await fireEvent.keyDown(window, { key: "F2" });
        await waitFor(() => expect(document.activeElement).toBe(formEl(container).querySelector('input[data-bind="seq.participantName"]')));
    });

    it("cascade: deleting the referenced class clears the participant's ref but keeps its name snapshot", async () => {
        const { container, store } = await mountSeq();
        await fireEvent.click(byTestId(container, "tree-seq-participant-sp-stock"));
        const select = formEl(container).querySelector('select[data-testid="seq-ref-select"]') as HTMLSelectElement;
        await fireEvent.change(select, { target: { value: "classifier:n-product" } });
        await waitFor(() => expect(store.getState().file.model.sequence![0].participants[2].ref).toEqual({ kind: "classifier", id: "n-product" }));
        expect(store.getState().file.model.sequence![0].participants[2].name).toBe("商品 Product");
        await fireEvent.click(byTestId(container, "view-tab-class"));
        await fireEvent.click(container.querySelector('.uml-tree [data-sel="classifier:n-product"]') as HTMLElement);
        await fireEvent.click(formEl(container).querySelector('[data-act="del-node"]') as HTMLElement);
        await fireEvent.click(byTestId(container, "confirm-ok"));
        const p = store.getState().file.model.sequence![0].participants[2];
        expect(p.ref).toBeUndefined();
        expect(p.name).toBe("商品 Product");
        // validation does not complain about the cleared ref
        await fireEvent.click(container.querySelector("#uml-btn-export") as HTMLButtonElement);
        await waitFor(() => expect(byTestId(container, "export-dialog")).not.toBeNull());
    });
});
