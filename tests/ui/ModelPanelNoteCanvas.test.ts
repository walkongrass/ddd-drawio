import { fireEvent, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computeClassLayout } from "@/model/drawio/classLayout";
import type { Classifier, ClassRelation, Model, Note, PackageNode } from "@/model/uml/types";
import { byTestId, mountPanel, queryByTestId, wait } from "./helpers";

function pkg(id: string, name: string, parentId: string | null = null): PackageNode {
    return { id, name, parentId };
}

function cls(id: string, name: string, kind: "class" | "interface" = "class", packageId: string | null = null): Classifier {
    return { id, kind, packageId, name, abstract: false, attributes: [], methods: [] };
}

function rel(id: string, fromId: string, toId: string): ClassRelation {
    return { id, kind: "ASSOCIATION", fromId, toId, label: "", fromMultiplicity: "", toMultiplicity: "" };
}

function note(id: string, text: string, targetKind: Note["targetKind"], targetId: string): Note {
    return { id, text, targetKind, targetId };
}

/** Canvas fixture: one package with two stacked classes + one relation; 3 auto notes + 1 manual note. */
function canvasModel(notes?: Note[]): Model {
    return {
        name: "画布备注",
        packages: [pkg("p1", "订单")],
        classifiers: [cls("c1", "订单 Order", "class", "p1"), cls("c2", "支付 Payment", "class", "p1")],
        relations: [rel("r1", "c1", "c2")],
        notes: notes ?? [
            note("nt-1", "第一条备注", "classifier", "c1"),
            note("nt-2", "第二条备注", "classifier", "c1"),
            note("nt-3", "连线备注", "relation", "r1"),
            note("nt-4", "手动备注", "classifier", "c2")
        ],
        layout: { notes: { "nt-4": { x: 420, y: 300 } } }
    };
}

let clock = 1000;

beforeEach(() => {
    clock = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const doc = document as Document & { elementFromPoint?: (x: number, y: number) => Element | null };
    if (typeof doc.elementFromPoint !== "function") {
        Object.defineProperty(document, "elementFromPoint", { value: () => null, configurable: true, writable: true });
    }
});

afterEach(() => {
    vi.restoreAllMocks();
});

async function press(target: Element, clientX = 0, clientY = 0): Promise<void> {
    await fireEvent.pointerDown(target, { button: 0, clientX, clientY });
    await fireEvent.pointerUp(window, { clientX, clientY });
}

async function dblClick(target: Element, clientX = 0, clientY = 0, options: { gap?: number; dx?: number } = {}): Promise<void> {
    clock += 10000;
    await press(target, clientX, clientY);
    clock += options.gap ?? 120;
    await press(target, clientX + (options.dx ?? 0), clientY);
    clock += 10000;
}

function noteGroup(container: HTMLElement, id: string): Element {
    const el = container.querySelector(`.uml-diagram .uml-note[data-note="${id}"]`);
    if (!el) {
        throw new Error(`note group ${id} not found`);
    }
    return el;
}

function noteRectEl(container: HTMLElement, id: string): SVGRectElement {
    return noteGroup(container, id).querySelector("rect.uml-note-box") as SVGRectElement;
}

function noteRect(container: HTMLElement, id: string): { x: number; y: number; w: number; h: number } {
    const rect = noteRectEl(container, id);
    return {
        x: Number(rect.getAttribute("x")),
        y: Number(rect.getAttribute("y")),
        w: Number(rect.getAttribute("width")),
        h: Number(rect.getAttribute("height"))
    };
}

function noteInput(container: HTMLElement): HTMLInputElement | null {
    return container.querySelector("#inline-note") as HTMLInputElement | null;
}

function noteWrap(container: HTMLElement): HTMLElement | null {
    return container.querySelector("#inline-note-wrap") as HTMLElement | null;
}

async function openNoteEditorByDblClick(container: HTMLElement, id: string, clientX = 10, clientY = 10): Promise<HTMLInputElement> {
    await dblClick(noteRectEl(container, id), clientX, clientY);
    await waitFor(() => expect(noteInput(container)).not.toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(noteInput(container)));
    return noteInput(container) as HTMLInputElement;
}

function modelOf(store: { getState(): { file: { model: Model } } }): Model {
    return store.getState().file.model;
}

describe("notes layer rendering (§11.2 / AC-108, AC-109)", () => {
    it("draws the notes layer topmost: dashed links (halo + visible line) in purple, then note labels", async () => {
        const model = canvasModel();
        const layout = computeClassLayout(model, "zh");
        const { container } = await mountPanel({ model });
        const svg = container.querySelector(".uml-diagram") as SVGSVGElement;
        const children = Array.from(svg.children);
        const firstNoteLink = children.findIndex((el) => el.classList.contains("uml-note-link-halo"));
        const lastNode = children.map((el) => el.classList.contains("uml-node")).lastIndexOf(true);
        const firstNoteLabel = children.findIndex((el) => el.classList.contains("uml-note"));
        expect(firstNoteLink).toBeGreaterThan(-1);
        expect(firstNoteLink).toBeGreaterThan(lastNode);
        // All dashed links come before all labels.
        const lastNoteLink = children.map((el) => el.classList.contains("uml-note-link-halo")).lastIndexOf(true);
        expect(firstNoteLabel).toBeGreaterThan(lastNoteLink);

        const box = layout.noteBoxes["nt-1"];
        const link = layout.noteEdges["nt-1"];
        const halo = container.querySelector('.uml-diagram .uml-note-link-halo[data-note-link="nt-1"]') as SVGPathElement;
        expect(halo).not.toBeNull();
        expect(halo.getAttribute("stroke")).toBe("transparent");
        expect(halo.getAttribute("stroke-width")).toBe("10");
        expect(halo.getAttribute("pointer-events")).toBe("stroke");
        const line = container.querySelector('.uml-diagram .uml-note-link[data-note-link-line="nt-1"]') as SVGPathElement;
        expect(line).not.toBeNull();
        expect(line.getAttribute("stroke")).toBe("#9c85d6");
        expect(line.getAttribute("stroke-width")).toBe("1.2");
        expect(line.getAttribute("stroke-dasharray")).toBe("4 3");
        expect(line.getAttribute("stroke-linecap")).toBe("round");
        expect(line.getAttribute("pointer-events")).toBe("none");
        const nums = (line.getAttribute("d") ?? "").match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
        expect(nums[0]).toBeCloseTo(link.sx, 1);
        expect(nums[1]).toBeCloseTo(link.sy, 1);
        expect(nums[2]).toBeCloseTo(link.ex, 1);
        expect(nums[3]).toBeCloseTo(link.ey, 1);

        const rect = noteRectEl(container, "nt-1");
        expect(rect.getAttribute("rx")).toBe("4");
        expect(rect.getAttribute("fill")).toBe("#f5f0ff");
        expect(rect.getAttribute("stroke")).toBe("#9c85d6");
        expect(rect.getAttribute("stroke-width")).toBe("1.2");
        expect(Number(rect.getAttribute("x"))).toBe(box.x);
        expect(Number(rect.getAttribute("y"))).toBe(box.y);
        expect(Number(rect.getAttribute("width"))).toBe(box.w);
        expect(Number(rect.getAttribute("height"))).toBe(box.h);
        const text = noteGroup(container, "nt-1").querySelector("text.uml-note-text") as SVGTextElement;
        expect(text.getAttribute("font-size")).toBe("11.5");
        expect(text.getAttribute("fill")).toBe("#4a3a7a");
        const tspans = Array.from(text.querySelectorAll("tspan"));
        expect(tspans.map((t) => t.textContent)).toEqual(["第一条备注"]);
        expect(Number(tspans[0].getAttribute("x"))).toBe(box.x + 8);
        expect(Number(tspans[0].getAttribute("y"))).toBe(box.y + 6 + 8);
    });

    it("renders multi-line notes as one tspan per pre-wrapped line with a 16px line height", async () => {
        const model = canvasModel([note("nt-multi", "第一行\n第二行", "classifier", "c1")]);
        model.layout = undefined;
        const { container } = await mountPanel({ model });
        const text = noteGroup(container, "nt-multi").querySelector("text.uml-note-text") as SVGTextElement;
        const tspans = Array.from(text.querySelectorAll("tspan"));
        expect(tspans.map((t) => t.textContent)).toEqual(["第一行", "第二行"]);
        const rect = noteRectEl(container, "nt-multi");
        expect(Number(rect.getAttribute("height"))).toBe(44);
        expect(Number(tspans[1].getAttribute("y")) - Number(tspans[0].getAttribute("y"))).toBe(16);
    });
});

describe("note selection and dragging (§11.4 / AC-112)", () => {
    it("clicking the dashed link hit area selects the note (not its target) and applies the selected style", async () => {
        const { container } = await mountPanel({ model: canvasModel() });
        const halo = container.querySelector('.uml-diagram .uml-note-link-halo[data-note-link="nt-1"]') as Element;
        await fireEvent.pointerDown(halo, { button: 0 });
        expect(noteGroup(container, "nt-1").classList.contains("is-selected")).toBe(true);
        const rect = noteRectEl(container, "nt-1");
        expect(rect.getAttribute("stroke")).toBe("#2563eb");
        expect(rect.getAttribute("stroke-width")).toBe("2");
        const line = container.querySelector('.uml-diagram .uml-note-link[data-note-link-line="nt-1"]') as Element;
        expect(line.getAttribute("stroke")).toBe("#2563eb");
        // The target class is not selected; the right panel shows the note form.
        expect(container.querySelector('.uml-diagram .uml-node[data-node="c1"]')?.classList.contains("is-selected")).toBe(false);
        expect(byTestId(container, "form-title").textContent).toBe("备注");
    });

    it("a click on the label without movement only selects the note (no layout.notes written)", async () => {
        const { container, store } = await mountPanel({ model: canvasModel() });
        await press(noteRectEl(container, "nt-1"), 100, 100);
        expect(noteGroup(container, "nt-1").classList.contains("is-selected")).toBe(true);
        expect(modelOf(store).layout?.notes).toEqual({ "nt-4": { x: 420, y: 300 } });
        expect(byTestId(container, "form-title").textContent).toBe("备注");
    });

    it("drags a note 1:1 with the pointer, freezes other notes during the drag, commits layout.notes and toasts", async () => {
        const model = canvasModel();
        const before = await mountPanel({ model, debounceMs: 5 });
        const { container, store, plugin } = before;
        const base = noteRect(container, "nt-1");
        const other = noteRect(container, "nt-2");
        expect(base.y).toBeGreaterThanOrEqual(28);

        await fireEvent.pointerDown(noteRectEl(container, "nt-1"), { button: 0, clientX: 100, clientY: 100 });
        // Below the 5px threshold: not active yet.
        await fireEvent.pointerMove(window, { clientX: 103, clientY: 102 });
        expect(noteRect(container, "nt-1")).toEqual(base);
        // Move far away: the dragged note follows the pointer 1:1; the other note stays at its snapshot.
        await fireEvent.pointerMove(window, { clientX: 400, clientY: 300 });
        expect(noteRect(container, "nt-1")).toEqual({ ...base, x: base.x + 300, y: base.y + 200 });
        expect(noteRect(container, "nt-2")).toEqual(other);

        await fireEvent.pointerUp(window, { clientX: 400, clientY: 300 });
        const state = modelOf(store);
        expect(state.layout?.notes?.["nt-1"]).toEqual({ x: base.x + 300, y: base.y + 200 });
        expect(state.layout?.notes?.["nt-4"]).toEqual({ x: 420, y: 300 });
        expect(byTestId(container, "toast").textContent).toBe("已移动备注标签（位置已保存、导出同步；「重置布局」可恢复）");
        // The dragged note stays selected.
        expect(noteGroup(container, "nt-1").classList.contains("is-selected")).toBe(true);
        expect(byTestId(container, "form-title").textContent).toBe("备注");
        await wait(20);
        const saved = plugin.files["projects/prj-legacy.json"] as { model: Model };
        expect(saved.model.layout?.notes?.["nt-1"]).toEqual({ x: base.x + 300, y: base.y + 200 });
    });

    it("a movement below 5px never activates a drag and never writes layout.notes", async () => {
        const { container, store } = await mountPanel({ model: canvasModel() });
        const base = noteRect(container, "nt-1");
        await fireEvent.pointerDown(noteRectEl(container, "nt-1"), { button: 0, clientX: 100, clientY: 100 });
        await fireEvent.pointerMove(window, { clientX: 103, clientY: 102 });
        await fireEvent.pointerUp(window, { clientX: 103, clientY: 102 });
        expect(modelOf(store).layout?.notes?.["nt-1"]).toBeUndefined();
        expect(noteRect(container, "nt-1")).toEqual(base);
        expect(noteGroup(container, "nt-1").classList.contains("is-selected")).toBe(true);
    });

    it("cancels with Escape or pointercancel: the note returns to its start and nothing is written", async () => {
        const { container, store } = await mountPanel({ model: canvasModel() });
        const base = noteRect(container, "nt-1");

        await fireEvent.pointerDown(noteRectEl(container, "nt-1"), { button: 0, clientX: 100, clientY: 100 });
        await fireEvent.pointerMove(window, { clientX: 200, clientY: 160 });
        expect(noteRect(container, "nt-1").x).toBe(base.x + 100);
        await fireEvent.keyDown(window, { key: "Escape" });
        expect(noteRect(container, "nt-1")).toEqual(base);
        await fireEvent.pointerUp(window, { clientX: 200, clientY: 160 });
        expect(modelOf(store).layout?.notes?.["nt-1"]).toBeUndefined();
        expect(noteRect(container, "nt-1")).toEqual(base);

        await fireEvent.pointerDown(noteRectEl(container, "nt-1"), { button: 0, clientX: 100, clientY: 100 });
        await fireEvent.pointerMove(window, { clientX: 200, clientY: 160 });
        await fireEvent.pointerCancel(window);
        expect(noteRect(container, "nt-1")).toEqual(base);
        await fireEvent.pointerUp(window, { clientX: 200, clientY: 160 });
        expect(modelOf(store).layout?.notes?.["nt-1"]).toBeUndefined();
    });

    it("divides the pointer delta by zoom while dragging (150%)", async () => {
        const { container, store } = await mountPanel({ model: canvasModel() });
        const base = noteRect(container, "nt-1");
        await fireEvent.click(container.querySelector("#uml-zoom-in") as HTMLElement);
        await fireEvent.click(container.querySelector("#uml-zoom-in") as HTMLElement);
        expect(byTestId(container, "zoom-pct").textContent).toBe("150%");

        await fireEvent.pointerDown(noteRectEl(container, "nt-1"), { button: 0, clientX: 100, clientY: 100 });
        await fireEvent.pointerMove(window, { clientX: 190, clientY: 160 }); // +90, +60 screen px → +60, +40 page px
        expect(noteRect(container, "nt-1")).toEqual({ ...base, x: base.x + 60, y: base.y + 40 });
        await fireEvent.pointerUp(window, { clientX: 190, clientY: 160 });
        expect(modelOf(store).layout?.notes?.["nt-1"]).toEqual({ x: base.x + 60, y: base.y + 40 });
    });
});

describe("inline note editing (§11.4 / AC-113)", () => {
    it("double-clicking a note label opens #inline-note over the label box with focus + select-all and spec attributes", async () => {
        const model = canvasModel();
        const layout = computeClassLayout(model, "zh");
        const { container } = await mountPanel({ model });
        const input = await openNoteEditorByDblClick(container, "nt-1");
        const wrap = noteWrap(container)!;
        const box = layout.noteBoxes["nt-1"];
        expect([wrap.style.left, wrap.style.top, wrap.style.width, wrap.style.height]).toEqual([
            `${box.x}px`,
            `${box.y}px`,
            `${box.w}px`,
            `${box.h}px`
        ]);
        expect(input.value).toBe("第一条备注");
        expect(input.maxLength).toBe(200);
        expect(input.getAttribute("aria-label")).toBe("编辑备注");
        expect(input.getAttribute("aria-invalid")).toBe("false");
        expect(input.style.fontSize).toBe("11.5px");
        expect(input.selectionStart).toBe(0);
        expect(input.selectionEnd).toBe("第一条备注".length);
        expect(byTestId(container, "form-title").textContent).toBe("备注");
        expect(queryByTestId(container, "create-menu")).toBeNull();
    });

    it("scales the overlay geometry and font with zoom (150%)", async () => {
        const model = canvasModel();
        const layout = computeClassLayout(model, "zh");
        const { container } = await mountPanel({ model });
        await fireEvent.click(container.querySelector("#uml-zoom-in") as HTMLElement);
        await fireEvent.click(container.querySelector("#uml-zoom-in") as HTMLElement);
        expect(byTestId(container, "zoom-pct").textContent).toBe("150%");
        // Select the note, then F2 opens the inline editor.
        await press(noteRectEl(container, "nt-1"), 10, 10);
        await fireEvent.keyDown(window, { key: "F2" });
        await waitFor(() => expect(noteInput(container)).not.toBeNull());
        const wrap = noteWrap(container)!;
        const input = noteInput(container)!;
        const box = layout.noteBoxes["nt-1"];
        expect([wrap.style.left, wrap.style.top, wrap.style.width, wrap.style.height]).toEqual([
            `${Math.round(box.x * 1.5 * 10) / 10}px`,
            `${Math.round(box.y * 1.5 * 10) / 10}px`,
            `${Math.round(box.w * 1.5 * 10) / 10}px`,
            `${Math.round(box.h * 1.5 * 10) / 10}px`
        ]);
        expect(input.style.fontSize).toBe("17.3px");
    });

    it("Enter commits trimmed text to the model and the canvas; unchanged text writes nothing and does not save", async () => {
        const { container, store, plugin } = await mountPanel({ model: canvasModel(), debounceMs: 5 });
        const input = await openNoteEditorByDblClick(container, "nt-1");
        input.value = "  改过的备注  ";
        await fireEvent.keyDown(input, { key: "Enter" });
        expect(noteInput(container)).toBeNull();
        expect(modelOf(store).notes?.find((n) => n.id === "nt-1")?.text).toBe("改过的备注");
        const tspans = Array.from(noteGroup(container, "nt-1").querySelectorAll("tspan"));
        expect(tspans.map((t) => t.textContent)).toEqual(["改过的备注"]);
        await wait(20);
        const saved = plugin.files["projects/prj-legacy.json"] as { model: Model };
        expect(saved.model.notes?.find((n) => n.id === "nt-1")?.text).toBe("改过的备注");

        // Unchanged (trim-equal) input closes without writing or saving.
        const savesBefore = plugin.saveCalls;
        const input2 = await openNoteEditorByDblClick(container, "nt-1");
        input2.value = "  改过的备注  ";
        await fireEvent.keyDown(input2, { key: "Enter" });
        expect(noteInput(container)).toBeNull();
        await wait(30);
        expect(plugin.saveCalls).toBe(savesBefore);
        expect(modelOf(store).notes?.find((n) => n.id === "nt-1")?.text).toBe("改过的备注");
    });

    it("Escape cancels without writing; blur commits", async () => {
        const { container, store } = await mountPanel({ model: canvasModel() });
        const input = await openNoteEditorByDblClick(container, "nt-1");
        input.value = "不会保存";
        await fireEvent.keyDown(input, { key: "Escape" });
        expect(noteInput(container)).toBeNull();
        expect(modelOf(store).notes?.find((n) => n.id === "nt-1")?.text).toBe("第一条备注");

        const input2 = await openNoteEditorByDblClick(container, "nt-1");
        input2.value = "失焦提交";
        await fireEvent.blur(input2);
        expect(noteInput(container)).toBeNull();
        expect(modelOf(store).notes?.find((n) => n.id === "nt-1")?.text).toBe("失焦提交");
    });

    it("Enter on an empty value keeps editing with red invalid state + role=alert bubble; typing non-empty clears it", async () => {
        const { container, store } = await mountPanel({ model: canvasModel() });
        const input = await openNoteEditorByDblClick(container, "nt-1");
        input.value = "   ";
        await fireEvent.keyDown(input, { key: "Enter" });
        expect(noteInput(container)).toBe(input);
        expect(noteWrap(container)!.classList.contains("is-invalid")).toBe(true);
        expect(input.getAttribute("aria-invalid")).toBe("true");
        const err = container.querySelector("#inline-note-err") as HTMLElement;
        expect(err.hidden).toBe(false);
        expect(err.getAttribute("role")).toBe("alert");
        expect(err.textContent).toBe("备注内容不能为空");
        expect(document.activeElement).toBe(input);
        expect(modelOf(store).notes?.find((n) => n.id === "nt-1")?.text).toBe("第一条备注");

        input.value = "恢复了";
        await fireEvent.input(input);
        expect(input.getAttribute("aria-invalid")).toBe("false");
        expect(noteWrap(container)!.classList.contains("is-invalid")).toBe(false);
        expect(err.hidden).toBe(true);
    });

    it("blur on an empty value cancels editing and toasts 备注内容不能为空", async () => {
        const { container, store } = await mountPanel({ model: canvasModel() });
        const input = await openNoteEditorByDblClick(container, "nt-1");
        input.value = "";
        await fireEvent.keyDown(input, { key: "Enter" }); // shows the error, stays editing
        expect(noteInput(container)).toBe(input);
        await fireEvent.blur(input);
        expect(noteInput(container)).toBeNull();
        expect(byTestId(container, "toast").textContent).toBe("备注内容不能为空");
        expect(modelOf(store).notes?.find((n) => n.id === "nt-1")?.text).toBe("第一条备注");
    });

    it("IME composition: Enter and Escape do not commit or close while composing", async () => {
        const { container, store } = await mountPanel({ model: canvasModel() });
        const input = await openNoteEditorByDblClick(container, "nt-1");
        input.value = "输入中";
        await fireEvent.keyDown(input, { key: "Enter", isComposing: true });
        expect(noteInput(container)).toBe(input);
        await fireEvent.keyDown(input, { key: "Escape", isComposing: true });
        expect(noteInput(container)).toBe(input);
        await fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
        expect(noteInput(container)).toBe(input);
        expect(modelOf(store).notes?.find((n) => n.id === "nt-1")?.text).toBe("第一条备注");
        // Once composition ends, Enter commits.
        await fireEvent.keyDown(input, { key: "Enter" });
        expect(noteInput(container)).toBeNull();
        expect(modelOf(store).notes?.find((n) => n.id === "nt-1")?.text).toBe("输入中");
    });

    it("truncates a commit to 200 code points", async () => {
        const { container, store } = await mountPanel({ model: canvasModel() });
        const input = await openNoteEditorByDblClick(container, "nt-1");
        input.value = "a".repeat(230);
        await fireEvent.keyDown(input, { key: "Enter" });
        expect(modelOf(store).notes?.find((n) => n.id === "nt-1")?.text).toBe("a".repeat(200));
    });

    it("switching projects discards an uncommitted inline note edit (nothing written to the old project)", async () => {
        const { container, store, plugin } = await mountPanel({ model: canvasModel() });
        const input = await openNoteEditorByDblClick(container, "nt-1");
        input.value = "未提交修改";
        await fireEvent.input(input);
        // Create a new project from the switcher: discardInlineEdits closes the editor without writing.
        await fireEvent.click(container.querySelector("#uml-btn-proj-menu") as HTMLElement);
        await fireEvent.click(byTestId(container, "project-new"));
        await waitFor(() => expect(noteInput(container)).toBeNull());
        await waitFor(() => expect(store.getState().projects.length).toBe(2));
        expect(modelOf(store).notes ?? []).toHaveLength(0);
        expect(queryByTestId(container, "note-target")).toBeNull();
        await waitFor(() => {
            const old = plugin.files["projects/prj-legacy.json"] as { model: Model } | undefined;
            expect(old?.model.notes?.find((n) => n.id === "nt-1")?.text).toBe("第一条备注");
        });
    });

    it("F2 on a selected note opens the inline editor; editing isolation: zoom shortcuts are off, clicking the canvas commits and keeps the selection", async () => {
        const { container, store } = await mountPanel({ model: canvasModel() });
        await press(noteRectEl(container, "nt-1"), 10, 10);
        expect(noteGroup(container, "nt-1").classList.contains("is-selected")).toBe(true);
        await fireEvent.keyDown(window, { key: "F2" });
        await waitFor(() => expect(noteInput(container)).not.toBeNull());
        const input = noteInput(container)!;
        expect(input.value).toBe("第一条备注");

        // Ctrl+= must not change zoom while the inline note editor is open.
        await fireEvent.keyDown(window, { key: "=", ctrlKey: true });
        expect(byTestId(container, "zoom-pct").textContent).toBe("100%");

        // Editing, then clicking another node on the canvas: commits and ends editing without changing selection.
        input.value = "点别处提交";
        await fireEvent.input(input);
        await fireEvent.pointerDown(container.querySelector('.uml-diagram .uml-node[data-node="c2"]') as Element, { button: 0 });
        expect(noteInput(container)).toBeNull();
        expect(modelOf(store).notes?.find((n) => n.id === "nt-1")?.text).toBe("点别处提交");
        expect(noteGroup(container, "nt-1").classList.contains("is-selected")).toBe(true);
        expect(byTestId(container, "form-title").textContent).toBe("备注");
    });
});

describe("four-way double-click mutual exclusion (§11.4)", () => {
    it("double-clicking a note label never opens the create menu, while blank double-click still does", async () => {
        const model = canvasModel();
        const layout = computeClassLayout(model, "zh");
        const { container } = await mountPanel({ model });
        // Note double-click → inline editor, no create menu.
        await openNoteEditorByDblClick(container, "nt-1");
        expect(queryByTestId(container, "create-menu")).toBeNull();
        await fireEvent.keyDown(noteInput(container)!, { key: "Escape" });
        expect(noteInput(container)).toBeNull();

        // Double-click on the dashed link halo is excluded: neither menu nor editor.
        await dblClick(container.querySelector('.uml-diagram .uml-note-link-halo[data-note-link="nt-2"]') as Element, 20, 20);
        expect(queryByTestId(container, "create-menu")).toBeNull();
        expect(noteInput(container)).toBeNull();

        // Blank canvas double-click still opens the create menu.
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
        await dblClick(svg, 5, 5);
        await waitFor(() => expect(queryByTestId(container, "create-menu")).not.toBeNull());
    });

    it("double-clicking a class name zone still opens inline rename (notes do not break the existing gestures)", async () => {
        const { container } = await mountPanel({ model: canvasModel() });
        const nameHit = container.querySelector('.uml-diagram [data-name-hit="node:c1"]') as Element;
        await dblClick(nameHit, 10, 10);
        await waitFor(() => expect(container.querySelector("#inline-rename")).not.toBeNull());
        expect(noteInput(container)).toBeNull();
        expect(container.querySelector("#inline-rename")?.getAttribute("data-rename-id")).toBe("c1");
    });
});
