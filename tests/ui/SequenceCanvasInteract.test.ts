import { fireEvent, waitFor } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { computeSequenceLayout } from "@/model/drawio/sequenceLayout";
import * as mod from "@/model/drawio/sequenceLayout";
import { createSequenceSample } from "@/model/uml/sample";
import type { Model, SequenceDiagram } from "@/model/uml/types";
import { byTestId, mountPanel, queryByTestId, zhMessages } from "./helpers";

// ---------------------------------------------------------------------------
// 0.13.0 D2 (task #151): interactive sequence canvas — spec v1.18 §26.3–§26.4
// (AC-482–499 / AC-460–481 interface parts).
//
// jsdom has no layout engine: the SVG rect is stubbed to (0,0,layoutW,layoutH)
// at zoom 1 so screen coordinates == view coordinates; the drag listeners live
// on window (pointermove / pointerup / pointercancel), mirroring UseCaseCanvas.
// ---------------------------------------------------------------------------

function seqModel(): Model {
    const model: Model = { name: "时序图", packages: [], classifiers: [], relations: [], sequence: createSequenceSample() };
    return model;
}

function seqSvg(container: HTMLElement): SVGSVGElement {
    const svg = container.querySelector(".uml-seq-diagram") as SVGSVGElement | null;
    if (!svg) {
        throw new Error("sequence svg not mounted");
    }
    return svg;
}

function mockRect(container: HTMLElement): { width: number; height: number } {
    const svg = seqSvg(container);
    const diagram = (window as unknown as { __seqModel?: Model }).__seqModel?.sequence?.[0] ?? createSequenceSample()[0];
    const layout = computeSequenceLayout(diagram, (window as unknown as { __seqModel?: Model }).__seqModel ?? seqModel());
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
    return { width: layout.width, height: layout.height };
}

async function mountSeq(model: Model = seqModel()) {
    const mounted = await mountPanel({ model, debounceMs: 5 });
    await fireEvent.click(byTestId(mounted.container, "view-tab-sequence"));
    await waitFor(() => expect(byTestId(mounted.container, "view-tab-sequence").getAttribute("aria-selected")).toBe("true"));
    // Keep the live model on window for layout maths (like ModelPanelSequence.test.ts does).
    (window as unknown as { __seqModel?: Model }).__seqModel = mounted.store.getState().file.model;
    return mounted;
}

function liveModel(store: { getState: () => { file: { model: Model } } }): Model {
    return store.getState().file.model;
}

function layoutOf(container: HTMLElement, store: { getState: () => { file: { model: Model } } }) {
    const model = liveModel(store);
    const diagram = model.sequence![0];
    return { model, diagram, layout: computeSequenceLayout(diagram, model) };
}

async function drag(from: { x: number; y: number }, to: { x: number; y: number }, steps = 4): Promise<void> {
    await fireEvent.pointerDown(fromTarget(from), { button: 0, clientX: from.x, clientY: from.y });
    for (let i = 1; i <= steps; i += 1) {
        await fireEvent.pointerMove(window, { clientX: from.x + ((to.x - from.x) * i) / steps, clientY: from.y + ((to.y - from.y) * i) / steps });
    }
    await fireEvent.pointerUp(window, { clientX: to.x, clientY: to.y });
}

let lastDownTarget: Element | null = null;
function fromTarget(_pt: { x: number; y: number }): Element {
    if (!lastDownTarget) {
        throw new Error("pointerdown target not set");
    }
    return lastDownTarget;
}

function formPill(container: HTMLElement): string {
    return container.querySelector("#uml-form .uml-pill")?.textContent ?? "";
}

function toastOf(container: HTMLElement): string {
    return byTestId(container, "toast").textContent ?? "";
}

beforeEach(() => {
    vi.restoreAllMocks();
    lastDownTarget = null;
    (window as unknown as { __seqModel?: Model }).__seqModel = undefined;
});

describe("AC-482–485 — drag-to-link, draft inline editor, commit", () => {
    it("dragging from a lifeline hit band to another lifeline opens the draft editor (kind sync, placeholder from → to, insertIndex by drop Y)", async () => {
        const { container, store } = await mountSeq();
        const rect = mockRect(container);
        const { diagram, layout } = layoutOf(container, store);
        const from = { x: layout.lifelineX[0], y: layout.headerBottom + 40 };
        const to = { x: layout.lifelineX[3], y: layout.rowY.get("sm-2")! + 8 };
        const hit = container.querySelector('[data-seq-lifeline-hit="sp-customer"]') as Element;
        expect(hit).not.toBeNull();

        // pointerdown on the hit band, move ≥ 5px → ghost + column highlight + preview row inserted
        await fireEvent.pointerDown(hit, { button: 0, clientX: from.x, clientY: from.y });
        await fireEvent.pointerMove(window, { clientX: from.x + 6, clientY: from.y + 2 });
        await fireEvent.pointerMove(window, { clientX: to.x, clientY: to.y });
        expect(queryByTestId(container, "seq-link-ghost")).not.toBeNull();
        expect(queryByTestId(container, "seq-drop-target")).not.toBeNull();
        // preview: 8 messages rendered (7 + draft row)
        expect(container.querySelectorAll(".uml-seq-message").length).toBe(diagram.messages.length + 1);

        await fireEvent.pointerUp(window, { clientX: to.x, clientY: to.y });
        const editor = byTestId(container, "seq-draft-editor");
        expect(editor).not.toBeNull();
        expect((byTestId(container, "seq-draft-kind") as HTMLSelectElement).value).toBe("sync");
        expect((byTestId(container, "seq-draft-input") as HTMLInputElement).placeholder).toBe("顾客 → 支付网关：消息文字，回车提交");
        // no model change until commit (draft is never persisted)
        expect(liveModel(store).sequence![0].messages).toHaveLength(7);
        expect(queryByTestId(container, "seq-link-ghost")).toBeNull();
        expect(queryByTestId(container, "seq-drop-target")).toBeNull();
    });

    it("Enter commits the draft at the drop index, selects the new message, toasts and enters chained linking (chainFrom = toId)", async () => {
        const { container, store } = await mountSeq();
        mockRect(container);
        const { layout } = layoutOf(container, store);
        const from = { x: layout.lifelineX[0], y: layout.headerBottom + 40 };
        const to = { x: layout.lifelineX[3], y: layout.rowY.get("sm-2")! + 8 };
        lastDownTarget = container.querySelector('[data-seq-lifeline-hit="sp-customer"]') as Element;
        await drag(from, to);
        const input = byTestId(container, "seq-draft-input") as HTMLInputElement;
        await fireEvent.input(input, { target: { value: "confirm(orderId)" } });
        await fireEvent.keyDown(input, { key: "Enter" });

        const model = liveModel(store);
        const msgs = model.sequence![0].messages;
        expect(msgs).toHaveLength(8);
        // insertIndex = first message with rowY > dropY (sm-2 rowY 136 < drop 144 → sm-3 at 180)
        expect(msgs[2]).toMatchObject({ kind: "sync", fromId: "sp-customer", toId: "sp-pay", label: "confirm(orderId)" });
        expect(toastOf(container)).toBe("已新建消息「confirm(orderId)」");
        // selected new message → message form
        expect(formPill(container)).toBe("消息");
        // chained linking hint bar shows
        expect(queryByTestId(container, "seq-chain-hint")?.textContent).toBe(zhMessages.seqChainHint);
        // one undo step restores the 7 messages
        expect(store.undo()).toBe(true);
        expect(liveModel(store).sequence![0].messages).toHaveLength(7);
    });

    it("empty label + Enter shows the red bar and does not commit; the editor stays open", async () => {
        const { container, store } = await mountSeq();
        mockRect(container);
        const { layout } = layoutOf(container, store);
        lastDownTarget = container.querySelector('[data-seq-lifeline-hit="sp-customer"]') as Element;
        await drag({ x: layout.lifelineX[0], y: layout.headerBottom + 40 }, { x: layout.lifelineX[3], y: layout.rowY.get("sm-2")! + 8 });
        const input = byTestId(container, "seq-draft-input") as HTMLInputElement;
        await fireEvent.keyDown(input, { key: "Enter" });
        expect(byTestId(container, "seq-draft-err").hidden).toBe(false);
        expect(byTestId(container, "seq-draft-err").textContent).toBe("消息文字不能为空");
        expect(queryByTestId(container, "seq-draft-editor")).not.toBeNull();
        expect(liveModel(store).sequence![0].messages).toHaveLength(7);
        // Esc cancels the draft without an undo step
        await fireEvent.keyDown(input, { key: "Escape" });
        expect(queryByTestId(container, "seq-draft-editor")).toBeNull();
        expect(store.canUndo()).toBe(false);
    });

    it("IME composing Enter is ignored", async () => {
        const { container, store } = await mountSeq();
        mockRect(container);
        const { layout } = layoutOf(container, store);
        lastDownTarget = container.querySelector('[data-seq-lifeline-hit="sp-customer"]') as Element;
        await drag({ x: layout.lifelineX[0], y: layout.headerBottom + 40 }, { x: layout.lifelineX[3], y: layout.rowY.get("sm-2")! + 8 });
        const input = byTestId(container, "seq-draft-input") as HTMLInputElement;
        await fireEvent.input(input, { target: { value: "ni" } });
        await fireEvent.keyDown(input, { key: "Enter", isComposing: true });
        expect(queryByTestId(container, "seq-draft-editor")).not.toBeNull();
        expect(liveModel(store).sequence![0].messages).toHaveLength(7);
    });

    it("dragging back onto the same lifeline = self-call draft; reply option is disabled", async () => {
        const { container, store } = await mountSeq();
        mockRect(container);
        const { layout } = layoutOf(container, store);
        const x = layout.lifelineX[3];
        const y = layout.lifelineBottom - 12;
        lastDownTarget = container.querySelector('[data-seq-lifeline-hit="sp-pay"]') as Element;
        await drag({ x, y }, { x: x + 2, y: y - 6 });
        const select = byTestId(container, "seq-draft-kind") as HTMLSelectElement;
        const reply = select.querySelector('option[value="reply"]') as HTMLOptionElement;
        expect(reply.disabled).toBe(true);
        expect((byTestId(container, "seq-draft-input") as HTMLInputElement).placeholder).toBe("支付网关 → 支付网关：消息文字，回车提交");
    });

    it("blur with text commits; blur with empty text cancels", async () => {
        const { container, store } = await mountSeq();
        mockRect(container);
        const { layout } = layoutOf(container, store);
        lastDownTarget = container.querySelector('[data-seq-lifeline-hit="sp-customer"]') as Element;
        await drag({ x: layout.lifelineX[0], y: layout.headerBottom + 40 }, { x: layout.lifelineX[3], y: layout.rowY.get("sm-2")! + 8 });
        const input = byTestId(container, "seq-draft-input") as HTMLInputElement;
        await fireEvent.input(input, { target: { value: "blur-commit" } });
        input.blur();
        await new Promise((r) => setTimeout(r, 120));
        expect(liveModel(store).sequence![0].messages.some((m) => m.label === "blur-commit")).toBe(true);

        // blur with empty text → cancel
        lastDownTarget = container.querySelector('[data-seq-lifeline-hit="sp-customer"]') as Element;
        await drag({ x: layout.lifelineX[0], y: layout.headerBottom + 40 }, { x: layout.lifelineX[2], y: layout.rowY.get("sm-2")! + 8 });
        const input2 = byTestId(container, "seq-draft-input") as HTMLInputElement;
        input2.blur();
        await new Promise((r) => setTimeout(r, 120));
        expect(queryByTestId(container, "seq-draft-editor")).toBeNull();
    });
});

describe("AC-487 / AC-499 — out-of-bounds release, Esc, pointercancel, window blur", () => {
    it("releasing outside the bounded drop area cancels and toasts seqDropLinkHint (no draft, no undo step)", async () => {
        const { container, store } = await mountSeq();
        mockRect(container);
        const { layout } = layoutOf(container, store);
        // far right of the last lifeline (outside the mirrored half-interval)
        lastDownTarget = container.querySelector('[data-seq-lifeline-hit="sp-customer"]') as Element;
        await drag({ x: layout.lifelineX[0], y: layout.headerBottom + 40 }, { x: layout.width + 50, y: layout.headerBottom + 60 });
        expect(queryByTestId(container, "seq-draft-editor")).toBeNull();
        expect(toastOf(container)).toBe(zhMessages.seqDropLinkHint);
        expect(liveModel(store).sequence![0].messages).toHaveLength(7);
        expect(store.canUndo()).toBe(false);
        // below the lifeline bottom + 16 pad → also out of bounds
        lastDownTarget = container.querySelector('[data-seq-lifeline-hit="sp-customer"]') as Element;
        await drag({ x: layout.lifelineX[0], y: layout.headerBottom + 40 }, { x: layout.lifelineX[2], y: layout.lifelineBottom + 60 });
        expect(queryByTestId(container, "seq-draft-editor")).toBeNull();
    });

    it("Esc during a drag cancels without a toast; pointercancel and window blur cancel the same way", async () => {
        const { container, store } = await mountSeq();
        mockRect(container);
        const { layout } = layoutOf(container, store);
        const hit = container.querySelector('[data-seq-lifeline-hit="sp-customer"]') as Element;
        const from = { x: layout.lifelineX[0], y: layout.headerBottom + 40 };
        const to = { x: layout.lifelineX[3], y: layout.rowY.get("sm-2")! + 8 };

        // Esc
        await fireEvent.pointerDown(hit, { button: 0, clientX: from.x, clientY: from.y });
        await fireEvent.pointerMove(window, { clientX: from.x + 6, clientY: from.y + 2 });
        await fireEvent.pointerMove(window, { clientX: to.x, clientY: to.y });
        expect(queryByTestId(container, "seq-link-ghost")).not.toBeNull();
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        await waitFor(() => expect(queryByTestId(container, "seq-link-ghost")).toBeNull());
        expect(queryByTestId(container, "seq-draft-editor")).toBeNull();
        expect(toastOf(container)).toBe("");
        await fireEvent.pointerUp(window, { clientX: to.x, clientY: to.y });
        expect(queryByTestId(container, "seq-draft-editor")).toBeNull();

        // pointercancel
        await fireEvent.pointerDown(hit, { button: 0, clientX: from.x, clientY: from.y });
        await fireEvent.pointerMove(window, { clientX: to.x, clientY: to.y });
        expect(queryByTestId(container, "seq-link-ghost")).not.toBeNull();
        await fireEvent.pointerCancel(window, { clientX: to.x, clientY: to.y });
        expect(queryByTestId(container, "seq-link-ghost")).toBeNull();
        expect(queryByTestId(container, "seq-draft-editor")).toBeNull();
        expect(toastOf(container)).toBe("");

        // window blur
        await fireEvent.pointerDown(hit, { button: 0, clientX: from.x, clientY: from.y });
        await fireEvent.pointerMove(window, { clientX: to.x, clientY: to.y });
        expect(queryByTestId(container, "seq-link-ghost")).not.toBeNull();
        window.dispatchEvent(new Event("blur"));
        await waitFor(() => expect(queryByTestId(container, "seq-link-ghost")).toBeNull());
        expect(queryByTestId(container, "seq-draft-editor")).toBeNull();
        expect(liveModel(store).sequence![0].messages).toHaveLength(7);
        expect(store.canUndo()).toBe(false);
    });
});

describe("AC-488 / AC-492 / AC-493 — click vs drag, header column reorder, message row reorder", () => {
    it("a press under 5px only selects the participant (no drag, no draft)", async () => {
        const { container, store } = await mountSeq();
        mockRect(container);
        const { layout } = layoutOf(container, store);
        const hit = container.querySelector('[data-seq-lifeline-hit="sp-order"]') as Element;
        await fireEvent.pointerDown(hit, { button: 0, clientX: layout.lifelineX[1], clientY: layout.headerBottom + 40 });
        await fireEvent.pointerMove(window, { clientX: layout.lifelineX[1] + 2, clientY: layout.headerBottom + 41 });
        await fireEvent.pointerUp(window, { clientX: layout.lifelineX[1] + 2, clientY: layout.headerBottom + 41 });
        expect(formPill(container)).toBe("参与者");
        expect(queryByTestId(container, "seq-draft-editor")).toBeNull();
        expect(liveModel(store).sequence![0].messages).toHaveLength(7);
        expect(store.canUndo()).toBe(false);
    });

    it("dragging a participant header reorders columns (nearest column, one undo step, toast)", async () => {
        const { container, store } = await mountSeq();
        mockRect(container);
        const { layout } = layoutOf(container, store);
        const header = container.querySelector('[data-seq-participant="sp-stock"]') as Element;
        const box = layout.headerBoxes["sp-stock"];
        const y = box.y + box.h / 2;
        await fireEvent.pointerDown(header, { button: 0, clientX: box.cx, clientY: y });
        await fireEvent.pointerMove(window, { clientX: box.cx - 10, clientY: y });
        await fireEvent.pointerMove(window, { clientX: layout.lifelineX[0] - 10, clientY: y });
        expect(queryByTestId(container, "seq-insert-line")).not.toBeNull();
        await fireEvent.pointerUp(window, { clientX: layout.lifelineX[0] - 10, clientY: y });
        expect(liveModel(store).sequence![0].participants.map((p) => p.id)).toEqual(["sp-stock", "sp-customer", "sp-order", "sp-pay"]);
        expect(toastOf(container)).toBe("已移动生命线「库存服务」");
        expect(store.undo()).toBe(true);
        expect(liveModel(store).sequence![0].participants.map((p) => p.id)).toEqual(["sp-customer", "sp-order", "sp-stock", "sp-pay"]);
    });

    it("dragging a message line reorders rows (drop Y index, one undo step, toast)", async () => {
        const { container, store } = await mountSeq();
        mockRect(container);
        const { layout } = layoutOf(container, store);
        const target = container.querySelector('[data-seq-message="sm-2"]') as Element;
        const y0 = layout.rowY.get("sm-2")!;
        const yDrop = layout.rowY.get("sm-4")! + 6;
        await fireEvent.pointerDown(target, { button: 0, clientX: 300, clientY: y0 });
        await fireEvent.pointerMove(window, { clientX: 300, clientY: y0 + 8 });
        await fireEvent.pointerMove(window, { clientX: 300, clientY: yDrop });
        expect(queryByTestId(container, "seq-insert-line")).not.toBeNull();
        await fireEvent.pointerUp(window, { clientX: 300, clientY: yDrop });
        const ids = liveModel(store).sequence![0].messages.map((m) => m.id);
        expect(ids.indexOf("sm-2")).toBeGreaterThan(ids.indexOf("sm-4"));
        expect(ids).toHaveLength(7);
        expect(toastOf(container)).toBe("已移动消息「reserve(items)」");
        expect(store.undo()).toBe(true);
        expect(liveModel(store).sequence![0].messages.map((m) => m.id)).toEqual(["sm-1", "sm-2", "sm-3", "sm-4", "sm-5", "sm-6", "sm-7"]);
    });
    // #173 ②: while dragging a message with the pointer moving INSIDE the same target row,
    // the preview layout must not be recomputed — the drag write is debounced by targetIndex.
    // Observable proxy: shownLayout identity — spy on computeSequenceLayout call count during
    // the same-index moves, then assert the reorder still commits on release (behaviour kept).
    it("dragging a message within the same target index does not recompute the layout (AC-564)", async () => {
        const { container, store } = await mountSeq();
        mockRect(container);
        const { layout } = layoutOf(container, store);
        const target = container.querySelector('[data-seq-message="sm-2"]') as Element;
        const y0 = layout.rowY.get("sm-2")!;
        const spy = vi.spyOn(mod, "computeSequenceLayout");
        await fireEvent.pointerDown(target, { button: 0, clientX: 300, clientY: y0 });
        await fireEvent.pointerMove(window, { clientX: 300, clientY: y0 + 8 }); // activate drag
        const afterActivate = spy.mock.calls.length;
        // several moves INSIDE the same row → targetIndex unchanged → zero recomputes
        await fireEvent.pointerMove(window, { clientX: 296, clientY: y0 + 10 });
        await fireEvent.pointerMove(window, { clientX: 304, clientY: y0 + 12 });
        await fireEvent.pointerMove(window, { clientX: 300, clientY: y0 + 11 });
        expect(spy.mock.calls.length).toBe(afterActivate);
        spy.mockRestore();
        await fireEvent.pointerUp(window, { clientX: 300, clientY: y0 + 11 });
        // same-index release = click-grade no-op (no reorder, no toast)
        const ids = liveModel(store).sequence![0].messages.map((m) => m.id);
        expect(ids).toEqual(["sm-1", "sm-2", "sm-3", "sm-4", "sm-5", "sm-6", "sm-7"]);
    });
});

describe("AC-489 / AC-491 — chained linking and the two message form buttons", () => {
    it("after an Enter commit, clicking another lifeline opens the next draft appended at the end; Esc ends the chain", async () => {
        const { container, store } = await mountSeq();
        mockRect(container);
        let { layout } = layoutOf(container, store);
        lastDownTarget = container.querySelector('[data-seq-lifeline-hit="sp-customer"]') as Element;
        await drag({ x: layout.lifelineX[0], y: layout.headerBottom + 40 }, { x: layout.lifelineX[3], y: layout.rowY.get("sm-2")! + 8 });
        const input = byTestId(container, "seq-draft-input") as HTMLInputElement;
        await fireEvent.input(input, { target: { value: "first" } });
        await fireEvent.keyDown(input, { key: "Enter" });
        expect(queryByTestId(container, "seq-chain-hint")).not.toBeNull();

        ({ layout } = layoutOf(container, store));
        // click sp-stock lifeline → draft from sp-pay to sp-stock, appended at the end
        const hit = container.querySelector('[data-seq-lifeline-hit="sp-stock"]') as Element;
        await fireEvent.pointerDown(hit, { button: 0, clientX: layout.lifelineX[2], clientY: layout.headerBottom + 60 });
        const input2 = byTestId(container, "seq-draft-input") as HTMLInputElement;
        expect(input2.placeholder).toBe("支付网关 → 库存服务：消息文字，回车提交");
        await fireEvent.input(input2, { target: { value: "second" } });
        await fireEvent.keyDown(input2, { key: "Enter" });
        const msgs = liveModel(store).sequence![0].messages;
        expect(msgs[msgs.length - 1]).toMatchObject({ kind: "sync", fromId: "sp-pay", toId: "sp-stock", label: "second" });

        // Esc ends the chain
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        await waitFor(() => expect(queryByTestId(container, "seq-chain-hint")).toBeNull());
    });

    it("message form shows ＋ 下一条 → and ＋ 返回; ＋ 返回 opens a reply draft after the message; self-call disables ＋ 返回", async () => {
        const { container, store } = await mountSeq();
        mockRect(container);
        await fireEvent.click(byTestId(container, "tree-seq-message-sm-4"));
        await waitFor(() => expect(formPill(container)).toBe("消息"));
        const next = byTestId(container, "seq-msg-next");
        const reply = byTestId(container, "seq-msg-reply") as HTMLButtonElement;
        expect(next.textContent).toBe("＋ 下一条 →");
        expect(reply.textContent).toBe("＋ 返回");
        expect(reply.disabled).toBe(false);
        expect(reply.title).toBe(zhMessages.seqMsgReplyTitle);

        await fireEvent.click(reply);
        const select = byTestId(container, "seq-draft-kind") as HTMLSelectElement;
        expect(select.value).toBe("reply");
        expect((byTestId(container, "seq-draft-input") as HTMLInputElement).placeholder).toBe("支付网关 → 订单服务：消息文字，回车提交");
        const input = byTestId(container, "seq-draft-input") as HTMLInputElement;
        await fireEvent.input(input, { target: { value: "paid-ok" } });
        await fireEvent.click(byTestId(container, "seq-draft-ok"));
        const msgs = liveModel(store).sequence![0].messages;
        const i4 = msgs.findIndex((m) => m.id === "sm-4");
        expect(msgs[i4 + 1]).toMatchObject({ kind: "reply", fromId: "sp-pay", toId: "sp-order", label: "paid-ok" });

        // ＋ 下一条 → enters chained linking from the message's receiver
        await fireEvent.click(byTestId(container, "tree-seq-message-sm-5"));
        await waitFor(() => expect(formPill(container)).toBe("消息"));
        await fireEvent.click(byTestId(container, "seq-msg-next"));
        expect(queryByTestId(container, "seq-chain-hint")).not.toBeNull();
        const { layout } = layoutOf(container, store);
        const hit = container.querySelector('[data-seq-lifeline-hit="sp-stock"]') as Element;
        await fireEvent.pointerDown(hit, { button: 0, clientX: layout.lifelineX[2], clientY: layout.headerBottom + 60 });
        expect((byTestId(container, "seq-draft-input") as HTMLInputElement).placeholder).toBe("订单服务 → 库存服务：消息文字，回车提交");
    });
});

describe("AC-497 — three-state seqDragging gating and Esc order", () => {
    it("Delete / F2 / undo are gated during a drag; Esc cancels the drag first, then clears the selection", async () => {
        const { container, store } = await mountSeq();
        mockRect(container);
        const { layout } = layoutOf(container, store);
        // select a message first
        await fireEvent.pointerDown(container.querySelector('[data-seq-message="sm-1"]') as Element, { button: 0, clientX: layout.lifelineX[0] + 20, clientY: layout.rowY.get("sm-1")! });
        await fireEvent.pointerUp(window, { clientX: layout.lifelineX[0] + 20, clientY: layout.rowY.get("sm-1")! });
        expect(formPill(container)).toBe("消息");
        // start a link drag and hold
        const hit = container.querySelector('[data-seq-lifeline-hit="sp-customer"]') as Element;
        const from = { x: layout.lifelineX[0], y: layout.headerBottom + 40 };
        await fireEvent.pointerDown(hit, { button: 0, clientX: from.x, clientY: from.y });
        await fireEvent.pointerMove(window, { clientX: from.x + 10, clientY: from.y + 4 });
        expect(queryByTestId(container, "seq-link-ghost")).not.toBeNull();
        // Delete is gated (no confirm dialog, nothing removed)
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true }));
        expect(queryByTestId(container, "confirm-dialog")).toBeNull();
        expect(liveModel(store).sequence![0].messages).toHaveLength(7);
        // F2 is gated (no form focus change)
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true, cancelable: true }));
        // Esc #1 cancels the drag (the lifeline press selected its participant — kept, like a click)
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        await waitFor(() => expect(queryByTestId(container, "seq-link-ghost")).toBeNull());
        expect(formPill(container)).toBe("参与者");
        // Esc #2 clears the selection
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        await waitFor(() => expect(formPill(container)).toBe("时序图"));
    });

    it("Delete is gated while a draft is open and while chained", async () => {
        const { container, store } = await mountSeq();
        mockRect(container);
        const { layout } = layoutOf(container, store);
        const hit = container.querySelector('[data-seq-lifeline-hit="sp-customer"]') as Element;
        await fireEvent.pointerDown(hit, { button: 0, clientX: layout.lifelineX[0], clientY: layout.headerBottom + 40 });
        await fireEvent.pointerMove(window, { clientX: layout.lifelineX[0] + 10, clientY: layout.headerBottom + 44 });
        await fireEvent.pointerMove(window, { clientX: layout.lifelineX[3], clientY: layout.rowY.get("sm-2")! + 8 });
        await fireEvent.pointerUp(window, { clientX: layout.lifelineX[3], clientY: layout.rowY.get("sm-2")! + 8 });
        expect(queryByTestId(container, "seq-draft-editor")).not.toBeNull();
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true }));
        expect(queryByTestId(container, "confirm-dialog")).toBeNull();
        // Esc #1 closes the draft only
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        await waitFor(() => expect(queryByTestId(container, "seq-draft-editor")).toBeNull());
        expect(liveModel(store).sequence![0].messages).toHaveLength(7);
    });
});

// ---------------------------------------------------------------------------
// 0.13.0 fix (task #154, F1 / AC-497): undo / redo keys are swallowed while the
// three-state seqDragging gate is active, so the browser's native undo never
// rewrites the last edited input (e.g. #uml-model-name) or steals focus.
// ---------------------------------------------------------------------------

function keydownWin(init: Record<string, unknown>): KeyboardEvent {
    const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
    window.dispatchEvent(event);
    return event;
}

async function typeProjectName(container: HTMLElement, value: string): Promise<void> {
    const nameInput = container.querySelector("#uml-model-name") as HTMLInputElement;
    nameInput.focus();
    await fireEvent.input(nameInput, { target: { value } });
    nameInput.blur();
}

describe("AC-497 (F1) — gated undo / redo keys are defaultPrevented (no native undo leak)", () => {
    it("chained: the first Ctrl+Z ends the chain and is defaultPrevented; the second undoes the commit; the project name is untouched", async () => {
        const { container, store } = await mountSeq();
        mockRect(container);
        const { layout } = layoutOf(container, store);
        // The project name input is the last edited field → the browser's native undo target.
        await typeProjectName(container, "W130-门控");
        expect(liveModel(store).name).toBe("W130-门控");
        const nameInput = container.querySelector("#uml-model-name") as HTMLInputElement;
        const hit = container.querySelector('[data-seq-lifeline-hit="sp-customer"]') as Element;
        await fireEvent.pointerDown(hit, { button: 0, clientX: layout.lifelineX[0], clientY: layout.headerBottom + 40 });
        await fireEvent.pointerMove(window, { clientX: layout.lifelineX[0] + 10, clientY: layout.headerBottom + 44 });
        await fireEvent.pointerMove(window, { clientX: layout.lifelineX[3], clientY: layout.rowY.get("sm-2")! + 8 });
        await fireEvent.pointerUp(window, { clientX: layout.lifelineX[3], clientY: layout.rowY.get("sm-2")! + 8 });
        const input = byTestId(container, "seq-draft-input") as HTMLInputElement;
        await fireEvent.input(input, { target: { value: "gateMsg" } });
        await fireEvent.keyDown(input, { key: "Enter" });
        expect(queryByTestId(container, "seq-chain-hint")).not.toBeNull();
        expect(liveModel(store).sequence![0].messages).toHaveLength(8);

        // press 1: ends the chain only, event swallowed, focus stays off the name input
        const first = keydownWin({ key: "z", ctrlKey: true });
        await waitFor(() => expect(queryByTestId(container, "seq-chain-hint")).toBeNull());
        expect(first.defaultPrevented).toBe(true);
        expect(liveModel(store).sequence![0].messages).toHaveLength(8);
        expect(liveModel(store).name).toBe("W130-门控");
        expect(document.activeElement).not.toBe(nameInput);
        expect(toastOf(container)).not.toBe(zhMessages.toastUndo);

        // press 2: the undo itself runs
        const second = keydownWin({ key: "z", ctrlKey: true });
        await waitFor(() => expect(liveModel(store).sequence![0].messages).toHaveLength(7));
        expect(second.defaultPrevented).toBe(true);
        expect(liveModel(store).name).toBe("W130-门控");
        expect(toastOf(container)).toBe(zhMessages.toastUndo);
    });

    it("chained: Ctrl+Y and Ctrl+Shift+Z are also defaultPrevented and only end the chain (no redo)", async () => {
        const { container, store } = await mountSeq();
        mockRect(container);
        const { layout } = layoutOf(container, store);
        const hit = container.querySelector('[data-seq-lifeline-hit="sp-customer"]') as Element;
        await fireEvent.pointerDown(hit, { button: 0, clientX: layout.lifelineX[0], clientY: layout.headerBottom + 40 });
        await fireEvent.pointerMove(window, { clientX: layout.lifelineX[0] + 10, clientY: layout.headerBottom + 44 });
        await fireEvent.pointerMove(window, { clientX: layout.lifelineX[3], clientY: layout.rowY.get("sm-2")! + 8 });
        await fireEvent.pointerUp(window, { clientX: layout.lifelineX[3], clientY: layout.rowY.get("sm-2")! + 8 });
        const input = byTestId(container, "seq-draft-input") as HTMLInputElement;
        await fireEvent.input(input, { target: { value: "gateMsg" } });
        await fireEvent.keyDown(input, { key: "Enter" });
        expect(queryByTestId(container, "seq-chain-hint")).not.toBeNull();
        const redoY = keydownWin({ key: "y", ctrlKey: true });
        await waitFor(() => expect(queryByTestId(container, "seq-chain-hint")).toBeNull());
        expect(redoY.defaultPrevented).toBe(true);
        expect(liveModel(store).sequence![0].messages).toHaveLength(8);
        // re-enter the chain via ＋ 下一条 → and try Ctrl+Shift+Z
        const created = liveModel(store).sequence![0].messages.find((m) => m.label === "gateMsg")!;
        await fireEvent.click(byTestId(container, `tree-seq-message-${created.id}`));
        await waitFor(() => expect(formPill(container)).toBe("消息"));
        await fireEvent.click(byTestId(container, "seq-msg-next"));
        expect(queryByTestId(container, "seq-chain-hint")).not.toBeNull();
        const redoShiftZ = keydownWin({ key: "z", ctrlKey: true, shiftKey: true });
        await waitFor(() => expect(queryByTestId(container, "seq-chain-hint")).toBeNull());
        expect(redoShiftZ.defaultPrevented).toBe(true);
        expect(liveModel(store).sequence![0].messages).toHaveLength(8);
    });

    it("during a link drag Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z are all defaultPrevented; the drag and the model stay untouched", async () => {
        const { container, store } = await mountSeq();
        mockRect(container);
        const { layout } = layoutOf(container, store);
        await typeProjectName(container, "W130-门控");
        const hit = container.querySelector('[data-seq-lifeline-hit="sp-customer"]') as Element;
        await fireEvent.pointerDown(hit, { button: 0, clientX: layout.lifelineX[0], clientY: layout.headerBottom + 40 });
        await fireEvent.pointerMove(window, { clientX: layout.lifelineX[0] + 10, clientY: layout.headerBottom + 44 });
        await fireEvent.pointerMove(window, { clientX: layout.lifelineX[3], clientY: layout.rowY.get("sm-2")! + 8 });
        expect(queryByTestId(container, "seq-link-ghost")).not.toBeNull();
        for (const init of [
            { key: "z", ctrlKey: true },
            { key: "y", ctrlKey: true },
            { key: "z", ctrlKey: true, shiftKey: true }
        ]) {
            const ev = keydownWin(init);
            expect(ev.defaultPrevented, JSON.stringify(init)).toBe(true);
        }
        expect(queryByTestId(container, "seq-link-ghost")).not.toBeNull();
        expect(liveModel(store).sequence![0].messages).toHaveLength(7);
        expect(liveModel(store).name).toBe("W130-门控");
    });

    it("holding Ctrl+Z from the chain state: the repeat events are swallowed too and never undo the model", async () => {
        const { container, store } = await mountSeq();
        mockRect(container);
        const { layout } = layoutOf(container, store);
        const hit = container.querySelector('[data-seq-lifeline-hit="sp-customer"]') as Element;
        await fireEvent.pointerDown(hit, { button: 0, clientX: layout.lifelineX[0], clientY: layout.headerBottom + 40 });
        await fireEvent.pointerMove(window, { clientX: layout.lifelineX[0] + 10, clientY: layout.headerBottom + 44 });
        await fireEvent.pointerMove(window, { clientX: layout.lifelineX[3], clientY: layout.rowY.get("sm-2")! + 8 });
        await fireEvent.pointerUp(window, { clientX: layout.lifelineX[3], clientY: layout.rowY.get("sm-2")! + 8 });
        const input = byTestId(container, "seq-draft-input") as HTMLInputElement;
        await fireEvent.input(input, { target: { value: "gateMsg" } });
        await fireEvent.keyDown(input, { key: "Enter" });
        expect(queryByTestId(container, "seq-chain-hint")).not.toBeNull();
        const first = keydownWin({ key: "z", ctrlKey: true });
        expect(first.defaultPrevented).toBe(true);
        await waitFor(() => expect(queryByTestId(container, "seq-chain-hint")).toBeNull());
        // key repeat (still held): swallowed, no undo
        const repeat = keydownWin({ key: "z", ctrlKey: true, repeat: true });
        expect(repeat.defaultPrevented).toBe(true);
        expect(liveModel(store).sequence![0].messages).toHaveLength(8);
        // release + a fresh press undoes normally
        window.dispatchEvent(new KeyboardEvent("keyup", { key: "z", ctrlKey: true, bubbles: true }));
        const fresh = keydownWin({ key: "z", ctrlKey: true });
        expect(fresh.defaultPrevented).toBe(true);
        await waitFor(() => expect(liveModel(store).sequence![0].messages).toHaveLength(7));
    });

    it("draft: Ctrl+Z inside the focused draft input stays native (not prevented) so typing undo keeps working (AC-497c)", async () => {
        const { container, store } = await mountSeq();
        mockRect(container);
        const { layout } = layoutOf(container, store);
        const hit = container.querySelector('[data-seq-lifeline-hit="sp-customer"]') as Element;
        await fireEvent.pointerDown(hit, { button: 0, clientX: layout.lifelineX[0], clientY: layout.headerBottom + 40 });
        await fireEvent.pointerMove(window, { clientX: layout.lifelineX[0] + 10, clientY: layout.headerBottom + 44 });
        await fireEvent.pointerMove(window, { clientX: layout.lifelineX[3], clientY: layout.rowY.get("sm-2")! + 8 });
        await fireEvent.pointerUp(window, { clientX: layout.lifelineX[3], clientY: layout.rowY.get("sm-2")! + 8 });
        const input = byTestId(container, "seq-draft-input") as HTMLInputElement;
        await waitFor(() => expect(document.activeElement).toBe(input));
        const ev = new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true });
        input.dispatchEvent(ev);
        expect(ev.defaultPrevented).toBe(false);
        expect(queryByTestId(container, "seq-draft-editor")).not.toBeNull();
        expect(liveModel(store).sequence![0].messages).toHaveLength(7);
    });
});

// ---------------------------------------------------------------------------
// 0.13.0 fix (task #155, F3 / AC-497): the gate must beat the editable-target
// early return. A canvas pointerdown calls preventDefault() (no focus move), so
// after typing in #uml-model-name the input keeps focus while a drag / chain
// owns the keyboard — Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z must still be swallowed
// (and the drag start blurs the panel input). Draft input stays native.
// ---------------------------------------------------------------------------

async function focusNameWithoutBlur(container: HTMLElement, value: string): Promise<HTMLInputElement> {
    const nameInput = container.querySelector("#uml-model-name") as HTMLInputElement;
    nameInput.focus();
    await fireEvent.input(nameInput, { target: { value } });
    expect(document.activeElement).toBe(nameInput);
    return nameInput;
}

describe("AC-497 (F3) — gate beats the editable-target early return while #uml-model-name keeps focus", () => {
    it("link drag started while the name input is focused: the drag blurs the input, undo/redo keys are swallowed, the drag survives and the name is untouched", async () => {
        const { container, store } = await mountSeq();
        mockRect(container);
        const { layout } = layoutOf(container, store);
        const nameInput = await focusNameWithoutBlur(container, "W130-门控");
        expect(liveModel(store).name).toBe("W130-门控");
        const hit = container.querySelector('[data-seq-lifeline-hit="sp-customer"]') as Element;
        await fireEvent.pointerDown(hit, { button: 0, clientX: layout.lifelineX[0], clientY: layout.headerBottom + 40 });
        await fireEvent.pointerMove(window, { clientX: layout.lifelineX[0] + 10, clientY: layout.headerBottom + 44 });
        await fireEvent.pointerMove(window, { clientX: layout.lifelineX[3], clientY: layout.rowY.get("sm-2")! + 8 });
        expect(queryByTestId(container, "seq-link-ghost")).not.toBeNull();
        // B: the drag start blurred the focused panel input (focus residue removed)
        expect(document.activeElement).not.toBe(nameInput);
        for (const init of [
            { key: "z", ctrlKey: true },
            { key: "y", ctrlKey: true },
            { key: "z", ctrlKey: true, shiftKey: true }
        ]) {
            const ev = keydownWin(init);
            expect(ev.defaultPrevented, JSON.stringify(init)).toBe(true);
        }
        expect(queryByTestId(container, "seq-link-ghost")).not.toBeNull();
        expect(liveModel(store).name).toBe("W130-门控");
        expect(liveModel(store).sequence![0].messages).toHaveLength(7);
        // the drag still completes into the draft editor; the draft input takes focus as usual
        await fireEvent.pointerUp(window, { clientX: layout.lifelineX[3], clientY: layout.rowY.get("sm-2")! + 8 });
        const draftInput = byTestId(container, "seq-draft-input") as HTMLInputElement;
        await waitFor(() => expect(document.activeElement).toBe(draftInput));
        // after the draft is cancelled the name input can be focused and typed into again (B)
        await fireEvent.keyDown(draftInput, { key: "Escape" });
        await waitFor(() => expect(queryByTestId(container, "seq-draft-editor")).toBeNull());
        nameInput.focus();
        expect(document.activeElement).toBe(nameInput);
        await fireEvent.input(nameInput, { target: { value: "W130-门控2" } });
        expect(liveModel(store).name).toBe("W130-门控2");
    });

    it("gate without B: if the name input is focused again mid-drag (no blur), undo/redo keys are still swallowed and the name stays untouched", async () => {
        const { container, store } = await mountSeq();
        mockRect(container);
        const { layout } = layoutOf(container, store);
        const nameInput = await focusNameWithoutBlur(container, "W130-门控");
        const hit = container.querySelector('[data-seq-lifeline-hit="sp-customer"]') as Element;
        await fireEvent.pointerDown(hit, { button: 0, clientX: layout.lifelineX[0], clientY: layout.headerBottom + 40 });
        await fireEvent.pointerMove(window, { clientX: layout.lifelineX[0] + 10, clientY: layout.headerBottom + 44 });
        await fireEvent.pointerMove(window, { clientX: layout.lifelineX[3], clientY: layout.rowY.get("sm-2")! + 8 });
        // simulate focus back in the name input while the drag is in flight
        nameInput.focus();
        expect(document.activeElement).toBe(nameInput);
        for (const init of [
            { key: "z", ctrlKey: true },
            { key: "y", ctrlKey: true },
            { key: "z", ctrlKey: true, shiftKey: true }
        ]) {
            const ev = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
            nameInput.dispatchEvent(ev);
            expect(ev.defaultPrevented, JSON.stringify(init)).toBe(true);
        }
        expect(queryByTestId(container, "seq-link-ghost")).not.toBeNull();
        expect(liveModel(store).name).toBe("W130-门控");
        expect(liveModel(store).sequence![0].messages).toHaveLength(7);
        await fireEvent.keyDown(window, { key: "Escape" });
        await fireEvent.pointerUp(window, { clientX: layout.lifelineX[3], clientY: layout.rowY.get("sm-2")! + 8 });
    });

    it("chained linking with the name input focused: Ctrl+Z is swallowed, ends the chain only, leaves the name and the new message intact; the second press undoes", async () => {
        const { container, store } = await mountSeq();
        mockRect(container);
        const { layout } = layoutOf(container, store);
        const hit = container.querySelector('[data-seq-lifeline-hit="sp-customer"]') as Element;
        await fireEvent.pointerDown(hit, { button: 0, clientX: layout.lifelineX[0], clientY: layout.headerBottom + 40 });
        await fireEvent.pointerMove(window, { clientX: layout.lifelineX[0] + 10, clientY: layout.headerBottom + 44 });
        await fireEvent.pointerMove(window, { clientX: layout.lifelineX[3], clientY: layout.rowY.get("sm-2")! + 8 });
        await fireEvent.pointerUp(window, { clientX: layout.lifelineX[3], clientY: layout.rowY.get("sm-2")! + 8 });
        const input = byTestId(container, "seq-draft-input") as HTMLInputElement;
        await fireEvent.input(input, { target: { value: "chainMsg" } });
        await fireEvent.keyDown(input, { key: "Enter" });
        expect(queryByTestId(container, "seq-chain-hint")).not.toBeNull();
        expect(liveModel(store).sequence![0].messages).toHaveLength(8);
        // user clicks the name input during the chain and types (focus stays in the input)
        const nameInput = await focusNameWithoutBlur(container, "W130-链");
        expect(liveModel(store).name).toBe("W130-链");
        // R4 口径: the chain gate swallows Ctrl+Z before the editable-target early return
        const first = new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true });
        nameInput.dispatchEvent(first);
        expect(first.defaultPrevented).toBe(true);
        await waitFor(() => expect(queryByTestId(container, "seq-chain-hint")).toBeNull());
        expect(liveModel(store).name).toBe("W130-链");
        expect(liveModel(store).sequence![0].messages).toHaveLength(8);
        expect(toastOf(container)).not.toBe(zhMessages.toastUndo);
        // second press: focus is still in the name input, but the gate is gone → native text undo in the field, not the model
        const second = new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true });
        nameInput.dispatchEvent(second);
        expect(second.defaultPrevented).toBe(false);
        expect(liveModel(store).sequence![0].messages).toHaveLength(8);
        // blur the field → the global undo runs: first the coalesced name edit, then the committed message
        nameInput.blur();
        const third = keydownWin({ key: "z", ctrlKey: true });
        expect(third.defaultPrevented).toBe(true);
        await waitFor(() => expect(liveModel(store).name).not.toBe("W130-链"));
        expect(liveModel(store).sequence![0].messages).toHaveLength(8);
        const fourth = keydownWin({ key: "z", ctrlKey: true });
        expect(fourth.defaultPrevented).toBe(true);
        await waitFor(() => expect(liveModel(store).sequence![0].messages).toHaveLength(7));
    });

    it("draft state is not gated: with the draft open and focus in the name input, Ctrl+Z is left to the field (native, not prevented)", async () => {
        const { container, store } = await mountSeq();
        mockRect(container);
        const { layout } = layoutOf(container, store);
        const hit = container.querySelector('[data-seq-lifeline-hit="sp-customer"]') as Element;
        await fireEvent.pointerDown(hit, { button: 0, clientX: layout.lifelineX[0], clientY: layout.headerBottom + 40 });
        await fireEvent.pointerMove(window, { clientX: layout.lifelineX[0] + 10, clientY: layout.headerBottom + 44 });
        await fireEvent.pointerMove(window, { clientX: layout.lifelineX[3], clientY: layout.rowY.get("sm-2")! + 8 });
        await fireEvent.pointerUp(window, { clientX: layout.lifelineX[3], clientY: layout.rowY.get("sm-2")! + 8 });
        expect(queryByTestId(container, "seq-draft-editor")).not.toBeNull();
        const nameInput = await focusNameWithoutBlur(container, "W130-草稿");
        const ev = new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true });
        nameInput.dispatchEvent(ev);
        expect(ev.defaultPrevented).toBe(false);
        expect(queryByTestId(container, "seq-draft-editor")).not.toBeNull();
        expect(liveModel(store).name).toBe("W130-草稿");
        expect(liveModel(store).sequence![0].messages).toHaveLength(7);
    });

    it("outside the gate: with the name input focused and no drag / dialog / chain, Ctrl+Z is native text undo (not prevented, AC-393)", async () => {
        const { container, store } = await mountSeq();
        mockRect(container);
        const nameInput = await focusNameWithoutBlur(container, "W130-原生");
        const ev = new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true });
        nameInput.dispatchEvent(ev);
        expect(ev.defaultPrevented).toBe(false);
        expect(liveModel(store).name).toBe("W130-原生");
    });
});

describe("AC-498 / AC-460–481 — zoom, editor clamping, undo gate, blur-chain end", () => {
    it("at 125% zoom the link drag maps client coordinates through the zoomed SVG rect (ghost snapped to the target column)", async () => {
        const { container, store } = await mountSeq();
        const svg = seqSvg(container);
        const model = liveModel(store);
        const layout = computeSequenceLayout(model.sequence![0], model);
        // 125% zoom: the SVG is rendered 1.25× larger; its rect starts at (10, 20).
        const zoom = 1.25;
        vi.spyOn(svg, "getBoundingClientRect").mockImplementation(
            () =>
                ({
                    left: 10,
                    top: 20,
                    width: layout.width * zoom,
                    height: layout.height * zoom,
                    right: 10 + layout.width * zoom,
                    bottom: 20 + layout.height * zoom,
                    x: 10,
                    y: 20,
                    toJSON: () => ({})
                }) as DOMRect
        );
        // The scroll container spans a wide viewport so the editor is not clamped on the right.
        const scroller = container.querySelector(".uml-canvas-scroll") as HTMLElement;
        vi.spyOn(scroller, "getBoundingClientRect").mockImplementation(
            () => ({ left: 0, top: 0, width: 1400, height: 900, right: 1400, bottom: 900, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect
        );
        // Click zoom-in once: 100% → 125% (preset ladder 1 → 1.25)
        await fireEvent.click(container.querySelector("#uml-zoom-in") as HTMLButtonElement);
        await waitFor(() => expect(byTestId(container, "zoom-pct").textContent).toBe("125%"));
        const hit = container.querySelector('[data-seq-lifeline-hit="sp-customer"]') as Element;
        const from = { x: 10 + layout.lifelineX[0] * zoom, y: 20 + (layout.headerBottom + 40) * zoom };
        const to = { x: 10 + layout.lifelineX[3] * zoom, y: 20 + (layout.rowY.get("sm-2")! + 8) * zoom };
        await fireEvent.pointerDown(hit, { button: 0, clientX: from.x, clientY: from.y });
        await fireEvent.pointerMove(window, { clientX: from.x + 10, clientY: from.y + 4 });
        await fireEvent.pointerMove(window, { clientX: to.x, clientY: to.y });
        expect(queryByTestId(container, "seq-link-ghost")).not.toBeNull();
        await fireEvent.pointerUp(window, { clientX: to.x, clientY: to.y });
        const editor = byTestId(container, "seq-draft-editor");
        expect(editor).not.toBeNull();
        await waitFor(() => expect((editor as HTMLElement).style.left).toBe(`${Math.round(to.x + 6)}px`));
        // the draft is anchored at the drop point (+6px) in screen coordinates, independent of zoom
        expect((editor as HTMLElement).style.top).toBe(`${Math.round(to.y + 6)}px`);
        expect((editor as HTMLElement).style.maxWidth).toBe("1384px");
        // committing at 125% still inserts at the right index
        const input = byTestId(container, "seq-draft-input") as HTMLInputElement;
        await fireEvent.input(input, { target: { value: "zoomed" } });
        await fireEvent.keyDown(input, { key: "Enter" });
        const msgs = liveModel(store).sequence![0].messages;
        expect(msgs[2]).toMatchObject({ label: "zoomed", fromId: "sp-customer", toId: "sp-pay" });
    });

    it("Ctrl+Z is gated while chained: the first press ends the chain, the second undoes the last commit", async () => {
        const { container, store } = await mountSeq();
        mockRect(container);
        const { layout } = layoutOf(container, store);
        const hit = container.querySelector('[data-seq-lifeline-hit="sp-customer"]') as Element;
        await fireEvent.pointerDown(hit, { button: 0, clientX: layout.lifelineX[0], clientY: layout.headerBottom + 40 });
        await fireEvent.pointerMove(window, { clientX: layout.lifelineX[0] + 10, clientY: layout.headerBottom + 44 });
        await fireEvent.pointerMove(window, { clientX: layout.lifelineX[3], clientY: layout.rowY.get("sm-2")! + 8 });
        await fireEvent.pointerUp(window, { clientX: layout.lifelineX[3], clientY: layout.rowY.get("sm-2")! + 8 });
        const input = byTestId(container, "seq-draft-input") as HTMLInputElement;
        await fireEvent.input(input, { target: { value: "chain-msg" } });
        await fireEvent.keyDown(input, { key: "Enter" });
        expect(queryByTestId(container, "seq-chain-hint")).not.toBeNull();
        expect(liveModel(store).sequence![0].messages).toHaveLength(8);
        // panel focus (undo requires a pointerdown / focusin inside the panel)
        await fireEvent.pointerDown(container.querySelector(".uml-model-panel") as Element, { button: 0 });
        // press 1: chain ends, nothing undone
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true }));
        await waitFor(() => expect(queryByTestId(container, "seq-chain-hint")).toBeNull());
        expect(liveModel(store).sequence![0].messages).toHaveLength(8);
        // press 2: undo runs
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true }));
        await waitFor(() => expect(liveModel(store).sequence![0].messages).toHaveLength(7));
    });

    it("window blur cancels an open draft and a chain (AC-499)", async () => {
        const { container, store } = await mountSeq();
        mockRect(container);
        const { layout } = layoutOf(container, store);
        const hit = container.querySelector('[data-seq-lifeline-hit="sp-customer"]') as Element;
        await fireEvent.pointerDown(hit, { button: 0, clientX: layout.lifelineX[0], clientY: layout.headerBottom + 40 });
        await fireEvent.pointerMove(window, { clientX: layout.lifelineX[0] + 10, clientY: layout.headerBottom + 44 });
        await fireEvent.pointerMove(window, { clientX: layout.lifelineX[3], clientY: layout.rowY.get("sm-2")! + 8 });
        await fireEvent.pointerUp(window, { clientX: layout.lifelineX[3], clientY: layout.rowY.get("sm-2")! + 8 });
        expect(queryByTestId(container, "seq-draft-editor")).not.toBeNull();
        window.dispatchEvent(new Event("blur"));
        await waitFor(() => expect(queryByTestId(container, "seq-draft-editor")).toBeNull());
        expect(liveModel(store).sequence![0].messages).toHaveLength(7);
    });

    it("switching the view tab cancels a drag / draft (chain does not survive the tab switch)", async () => {
        const { container, store } = await mountSeq();
        mockRect(container);
        const { layout } = layoutOf(container, store);
        const hit = container.querySelector('[data-seq-lifeline-hit="sp-customer"]') as Element;
        await fireEvent.pointerDown(hit, { button: 0, clientX: layout.lifelineX[0], clientY: layout.headerBottom + 40 });
        await fireEvent.pointerMove(window, { clientX: layout.lifelineX[0] + 10, clientY: layout.headerBottom + 44 });
        await fireEvent.pointerMove(window, { clientX: layout.lifelineX[3], clientY: layout.rowY.get("sm-2")! + 8 });
        await fireEvent.pointerUp(window, { clientX: layout.lifelineX[3], clientY: layout.rowY.get("sm-2")! + 8 });
        expect(queryByTestId(container, "seq-draft-editor")).not.toBeNull();
        await fireEvent.click(byTestId(container, "view-tab-class"));
        await waitFor(() => expect(byTestId(container, "view-tab-class").getAttribute("aria-selected")).toBe("true"));
        await fireEvent.click(byTestId(container, "view-tab-sequence"));
        await waitFor(() => expect(byTestId(container, "view-tab-sequence").getAttribute("aria-selected")).toBe("true"));
        expect(queryByTestId(container, "seq-draft-editor")).toBeNull();
        expect(liveModel(store).sequence![0].messages).toHaveLength(7);
    });
});
