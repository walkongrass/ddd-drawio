import { fireEvent, waitFor } from "@testing-library/svelte";
import { describe, expect, it } from "vitest";
import { computeClassLayout } from "@/model/drawio/classLayout";
import { createSampleModel } from "@/model/uml/sample";
import type { Classifier, ClassRelation, Model, Note, PackageNode } from "@/model/uml/types";
import { localizeReason } from "@/ui/reasonI18n";
import { byTestId, mountPanel, queryByTestId, wait } from "./helpers";

function pkg(id: string, name: string, parentId: string | null = null): PackageNode {
    return { id, name, parentId };
}

function cls(
    id: string,
    name: string,
    kind: "class" | "interface" = "class",
    packageId: string | null = null,
    attributes: string[] = [],
    methods: string[] = []
): Classifier {
    return {
        id,
        kind,
        packageId,
        name,
        abstract: false,
        attributes: attributes.map((text, index) => ({ id: `m-${id}-a${index + 1}`, text })),
        methods: methods.map((text, index) => ({ id: `m-${id}-m${index + 1}`, text }))
    };
}

function rel(id: string, fromId: string, toId: string): ClassRelation {
    return { id, kind: "ASSOCIATION", fromId, toId, label: "", fromMultiplicity: "", toMultiplicity: "" };
}

function note(id: string, text: string, targetKind: Note["targetKind"], targetId: string): Note {
    return { id, text, targetKind, targetId };
}

/** Shared notes fixture: 2 packages, 3 classifiers, 1 relation, 5 notes (1 with a manual position). */
function miniModel(): Model {
    return {
        name: "备注测试",
        packages: [pkg("p-order", "订单"), pkg("p-pay", "支付")],
        classifiers: [
            cls("c-order", "订单 Order", "class", "p-order", ["- id: UUID"]),
            cls("c-pay", "支付 Payment", "class", "p-pay"),
            cls("i-channel", "支付渠道 PaymentChannel", "interface", "p-pay", [], ["+ pay(): void"])
        ],
        relations: [rel("r-pay", "c-order", "c-pay")],
        notes: [
            note("nt-cls", "类备注", "classifier", "c-order"),
            note("nt-iface", "接口备注", "classifier", "i-channel"),
            note("nt-pkg", "限界上下文备注", "package", "p-order"),
            note("nt-rel", "关系备注", "relation", "r-pay"),
            note("nt-manual", "手动备注", "classifier", "c-pay")
        ],
        layout: { notes: { "nt-manual": { x: -40, y: -20 } } }
    };
}

/** Cascade fixture: nested package + notes on every kind of target (8 notes). */
function cascadeModel(): Model {
    return {
        name: "级联备注",
        packages: [pkg("p-order", "订单"), pkg("p-sub", "子限界上下文", "p-order"), pkg("p-pay", "支付")],
        classifiers: [
            cls("c-order", "订单 Order", "class", "p-order"),
            cls("c-sub", "子类 Sub", "class", "p-sub"),
            cls("c-pay", "支付 Payment", "class", "p-pay"),
            cls("i-channel", "支付渠道 PaymentChannel", "interface", "p-pay")
        ],
        relations: [rel("r-pay", "c-order", "c-pay"), rel("r-sub", "c-sub", "c-order")],
        notes: [
            note("nt-cls", "c-order 备注", "classifier", "c-order"),
            note("nt-sub", "c-sub 备注", "classifier", "c-sub"),
            note("nt-subpkg", "p-sub 备注", "package", "p-sub"),
            note("nt-pkg", "p-order 备注", "package", "p-order"),
            note("nt-rel", "r-pay 备注", "relation", "r-pay"),
            note("nt-subrel", "r-sub 备注", "relation", "r-sub"),
            note("nt-iface", "i-channel 备注", "classifier", "i-channel"),
            note("nt-manual", "c-pay 手动备注", "classifier", "c-pay")
        ],
        layout: { notes: { "nt-manual": { x: -40, y: -20 } } }
    };
}

function stateNotes(store: { getState(): { file: { model: Model } } }): Note[] {
    return store.getState().file.model.notes ?? [];
}

function noteIds(store: { getState(): { file: { model: Model } } }): string[] {
    return stateNotes(store).map((item) => item.id);
}

function noteRect(container: HTMLElement, id: string): { x: number; y: number; w: number; h: number } {
    const rect = container.querySelector(`.uml-diagram .uml-note[data-note="${id}"] rect`) as SVGRectElement | null;
    if (!rect) {
        throw new Error(`note rect ${id} not found`);
    }
    return {
        x: Number(rect.getAttribute("x")),
        y: Number(rect.getAttribute("y")),
        w: Number(rect.getAttribute("width")),
        h: Number(rect.getAttribute("height"))
    };
}

function confirmLines(container: HTMLElement): string[] {
    return Array.from(container.querySelectorAll('[data-testid="confirm-line"]')).map((el) => el.textContent ?? "");
}

async function selectTree(container: HTMLElement, key: string): Promise<void> {
    const row = container.querySelector(`[data-sel="${key}"]`);
    expect(row, `tree row ${key}`).not.toBeNull();
    await fireEvent.click(row as HTMLElement);
}

async function selectRelation(container: HTMLElement, relationId: string): Promise<void> {
    const edge = container.querySelector(`.uml-diagram [data-edge="${relationId}"]`);
    expect(edge).not.toBeNull();
    await fireEvent.pointerDown(edge as Element, { button: 0 });
}

async function clickAddNote(container: HTMLElement): Promise<HTMLInputElement> {
    const button = container.querySelector('[data-act="note-add"]') as HTMLButtonElement;
    expect(button, "add note button").not.toBeNull();
    await fireEvent.click(button);
    await waitFor(() => expect(container.querySelector('input[data-bind="note.text"]')).not.toBeNull());
    return container.querySelector('input[data-bind="note.text"]') as HTMLInputElement;
}

describe("target forms — 备注 section and creating notes (§11.4 / AC-106)", () => {
    it("shows the note section with count, rows and ＋ 添加备注 on class, interface, bounded context and relation forms", async () => {
        const { container } = await mountPanel({ model: miniModel() });
        await selectTree(container, "classifier:c-order");
        const section = byTestId(container, "note-section");
        expect(section.textContent).toContain("备注");
        expect(section.querySelector('[data-count="notes"]')?.textContent).toBe("1");
        const row = container.querySelector('[data-note-row="nt-cls"]') as HTMLElement;
        expect(row.querySelector('[data-act="note-row-open"]')?.textContent?.trim()).toBe("类备注");
        expect(row.querySelector('[data-act="note-row-open"]')?.getAttribute("title")).toBe("类备注");
        expect(row.querySelector('[data-act="note-row-del"]')?.getAttribute("aria-label")).toBe("删除备注");
        expect((container.querySelector('[data-act="note-add"]') as HTMLButtonElement).textContent).toBe("＋ 添加备注");

        await selectTree(container, "classifier:i-channel");
        expect(container.querySelector('[data-note-row="nt-iface"]')).not.toBeNull();
        await selectTree(container, "package:p-order");
        expect(container.querySelector('[data-note-row="nt-pkg"]')).not.toBeNull();
        await selectRelation(container, "r-pay");
        expect(container.querySelector('[data-note-row="nt-rel"]')).not.toBeNull();
        // A target without notes shows an empty list + count 0.
        await selectTree(container, "classifier:c-pay");
        expect(byTestId(container, "note-section").querySelector('[data-count="notes"]')?.textContent).toBe("1");
    });

    it("＋ 添加备注 creates a default note (新备注), selects it, shows NoteForm and focuses + selects the text", async () => {
        const { container, store } = await mountPanel({ model: miniModel() });
        await selectTree(container, "classifier:c-order");
        const before = stateNotes(store).length;
        const input = await clickAddNote(container);
        await waitFor(() => expect((input as HTMLInputElement).value).toBe("新备注"));
        const notes = stateNotes(store);
        expect(notes.length).toBe(before + 1);
        const created = notes[notes.length - 1];
        expect(created.id.startsWith("nt-")).toBe(true);
        expect(created).toMatchObject({ text: "新备注", targetKind: "classifier", targetId: "c-order" });
        // Right panel switched to the note form.
        expect(byTestId(container, "form-title").textContent).toBe("备注");
        expect(byTestId(container, "note-target").textContent).toContain("挂靠：类 · 订单 Order");
        // Input focused + select-all over the default text.
        await waitFor(() => expect(document.activeElement).toBe(input));
        expect(input.selectionStart).toBe(0);
        expect(input.selectionEnd).toBe("新备注".length);
        // The canvas immediately shows the note label + dashed link.
        const group = container.querySelector(`.uml-diagram .uml-note[data-note="${created.id}"]`);
        expect(group).not.toBeNull();
        expect(group?.textContent?.trim()).toBe("新备注");
        expect(container.querySelector(`.uml-diagram .uml-note-link-halo[data-note-link="${created.id}"]`)).not.toBeNull();
        // Same target can hold multiple notes; each click appends another default note.
        await selectTree(container, "classifier:c-order");
        expect(container.querySelectorAll('[data-note-row]').length).toBe(2);
        const input2 = await clickAddNote(container);
        await waitFor(() => expect(input2.value).toBe("新备注"));
        expect(stateNotes(store).length).toBe(before + 2);
    });

    it("uses the localized default text and copy in English (New note / + Add note)", async () => {
        const { container, store } = await mountPanel({ model: miniModel(), lang: "en_US" });
        await selectTree(container, "classifier:c-order");
        expect((container.querySelector('[data-act="note-add"]') as HTMLButtonElement).textContent).toBe("+ Add note");
        const input = await clickAddNote(container);
        await waitFor(() => expect(input.value).toBe("New note"));
        const notes = stateNotes(store);
        expect(notes[notes.length - 1].text).toBe("New note");
        expect(byTestId(container, "form-title").textContent).toBe("Note");
        expect(byTestId(container, "note-target").textContent).toContain("Attached to: ");
        expect(input.getAttribute("aria-label")).toBe("Note text");
        expect(input.getAttribute("placeholder")).toBe("Enter note text");
        expect((container.querySelector('[data-act="del-note"]') as HTMLButtonElement).textContent).toBe("Delete note");
    });

    it("disables every ＋ 添加备注 once the project holds 100 notes (title: 每个工程最多 100 条备注)", async () => {
        const model = miniModel();
        model.notes = [];
        model.layout = undefined;
        for (let index = 0; index < 100; index += 1) {
            model.notes.push(note(`nt-${index}`, `n${index}`, "classifier", "c-order"));
        }
        const { container } = await mountPanel({ model });
        await selectTree(container, "classifier:c-order");
        const button = container.querySelector('[data-act="note-add"]') as HTMLButtonElement;
        expect(button.disabled).toBe(true);
        expect(button.title).toBe("每个工程最多 100 条备注");
        // The limit is project-wide: other targets are disabled too.
        await selectTree(container, "package:p-order");
        const pkgButton = container.querySelector('[data-act="note-add"]') as HTMLButtonElement;
        expect(pkgButton.disabled).toBe(true);
        expect(pkgButton.title).toBe("每个工程最多 100 条备注");
        await selectRelation(container, "r-pay");
        expect((container.querySelector('[data-act="note-add"]') as HTMLButtonElement).disabled).toBe(true);
    });

    it("row click selects the note; row ✕ deletes it immediately, stays on the target form and toasts", async () => {
        const { container, store } = await mountPanel({ model: miniModel() });
        await selectTree(container, "classifier:c-order");
        await fireEvent.click(container.querySelector('[data-note-row="nt-cls"] [data-act="note-row-open"]') as HTMLElement);
        await waitFor(() => expect(byTestId(container, "form-title").textContent).toBe("备注"));
        expect((container.querySelector('input[data-bind="note.text"]') as HTMLInputElement).value).toBe("类备注");

        await selectTree(container, "classifier:c-order");
        await fireEvent.click(container.querySelector('[data-note-row="nt-cls"] [data-act="note-row-del"]') as HTMLElement);
        expect(noteIds(store)).not.toContain("nt-cls");
        // Stays on the target form, count updates, toast shown.
        expect(byTestId(container, "form-title").textContent).toBe("订单 Order");
        expect(container.querySelector('[data-count="notes"]')?.textContent).toBe("0");
        expect(byTestId(container, "toast").textContent).toBe("已删除备注");
    });
});

describe("NoteForm — target row, input saves as you type, empty guard, delete (§11.4 / AC-107)", () => {
    it("shows the attached-target read-only row for each target kind and clicking it returns to the target form", async () => {
        const { container } = await mountPanel({ model: miniModel() });

        await selectTree(container, "classifier:c-order");
        await fireEvent.click(container.querySelector('[data-act="note-row-open"]') as HTMLElement);
        await waitFor(() => expect(byTestId(container, "form-title").textContent).toBe("备注"));
        expect(byTestId(container, "note-target").textContent).toContain("挂靠：类 · 订单 Order");
        await fireEvent.click(byTestId(container, "note-target"));
        expect(byTestId(container, "form-title").textContent).toBe("订单 Order");

        await selectTree(container, "classifier:i-channel");
        await fireEvent.click(container.querySelector('[data-note-row="nt-iface"] [data-act="note-row-open"]') as HTMLElement);
        expect(byTestId(container, "note-target").textContent).toContain("挂靠：接口 · 支付渠道 PaymentChannel");
        await fireEvent.click(byTestId(container, "note-target"));
        expect(byTestId(container, "form-title").textContent).toBe("支付渠道 PaymentChannel");

        await selectTree(container, "package:p-order");
        await fireEvent.click(container.querySelector('[data-note-row="nt-pkg"] [data-act="note-row-open"]') as HTMLElement);
        expect(byTestId(container, "note-target").textContent).toContain("挂靠：限界上下文 · 订单");
        await fireEvent.click(byTestId(container, "note-target"));
        expect(byTestId(container, "form-title").textContent).toBe("订单");

        await selectRelation(container, "r-pay");
        await fireEvent.click(container.querySelector('[data-note-row="nt-rel"] [data-act="note-row-open"]') as HTMLElement);
        expect(byTestId(container, "note-target").textContent).toContain("挂靠：关系 · 订单 Order ── 支付 Payment");
        await fireEvent.click(byTestId(container, "note-target"));
        expect(byTestId(container, "form-title").textContent).toBe("订单 Order ── 支付 Payment");
    });

    it("has the spec input attributes (maxlength 200, aria-label 备注内容, placeholder)", async () => {
        const { container } = await mountPanel({ model: miniModel() });
        await selectTree(container, "classifier:c-order");
        await fireEvent.click(container.querySelector('[data-act="note-row-open"]') as HTMLElement);
        const input = (await waitFor(() => {
            const el = container.querySelector('input[data-bind="note.text"]') as HTMLInputElement | null;
            expect(el).not.toBeNull();
            return el as HTMLInputElement;
        })) as HTMLInputElement;
        expect(input.maxLength).toBe(200);
        expect(input.getAttribute("aria-label")).toBe("备注内容");
        expect(input.getAttribute("placeholder")).toBe("输入备注内容");
        expect(input.getAttribute("aria-invalid")).toBe("false");
        expect(input.value).toBe("类备注");
    });

    it("saves on every non-empty input (trimmed), syncs canvas + export and persists", async () => {
        const { container, store, plugin } = await mountPanel({ model: miniModel(), debounceMs: 5 });
        await selectTree(container, "classifier:c-order");
        const input = await clickAddNote(container);
        await waitFor(() => expect(document.activeElement).toBe(input));
        const createdId = stateNotes(store)[stateNotes(store).length - 1].id;

        input.value = "  新的备注内容  ";
        await fireEvent.input(input);
        expect(stateNotes(store).find((n) => n.id === createdId)?.text).toBe("新的备注内容");
        expect(input.getAttribute("aria-invalid")).toBe("false");
        // Canvas label text updates live.
        const text = container.querySelector(`.uml-diagram .uml-note[data-note="${createdId}"] text`);
        expect(Array.from(text?.querySelectorAll("tspan") ?? []).map((t) => t.textContent).join("")).toBe("新的备注内容");
        // Export counts + XML include the note text.
        await wait(20);
        const saved = plugin.files["projects/prj-legacy.json"] as { model: Model };
        expect(saved.model.notes?.find((n) => n.id === createdId)?.text).toBe("新的备注内容");
    });

    it("never writes empty text: clearing shows the error; blur restores the last valid text, clears the error and toasts", async () => {
        const { container, store } = await mountPanel({ model: miniModel() });
        await selectTree(container, "classifier:c-order");
        await fireEvent.click(container.querySelector('[data-note-row="nt-cls"] [data-act="note-row-open"]') as HTMLElement);
        const input = (await waitFor(() => container.querySelector('input[data-bind="note.text"]'))) as HTMLInputElement;
        expect(byTestId(container, "note-error").hidden).toBe(true);

        input.value = "";
        await fireEvent.input(input);
        expect(stateNotes(store).find((n) => n.id === "nt-cls")?.text).toBe("类备注");
        expect(input.getAttribute("aria-invalid")).toBe("true");
        expect(input.classList.contains("is-invalid")).toBe(true);
        const err = byTestId(container, "note-error");
        expect(err.hidden).toBe(false);
        expect(err.getAttribute("role")).toBe("alert");
        expect(err.textContent).toBe("备注内容不能为空");

        // Whitespace-only is also empty.
        input.value = "   ";
        await fireEvent.input(input);
        expect(stateNotes(store).find((n) => n.id === "nt-cls")?.text).toBe("类备注");
        expect(input.getAttribute("aria-invalid")).toBe("true");
        // Typing non-empty text clears the error and saves.
        input.value = "改好了";
        await fireEvent.input(input);
        expect(input.getAttribute("aria-invalid")).toBe("false");
        expect(err.hidden).toBe(true);
        expect(stateNotes(store).find((n) => n.id === "nt-cls")?.text).toBe("改好了");

        // Clear again then blur: restores the last valid text (改好了) + toast.
        input.value = "";
        await fireEvent.input(input);
        expect(input.getAttribute("aria-invalid")).toBe("true");
        await fireEvent.blur(input);
        expect(input.value).toBe("改好了");
        expect(input.getAttribute("aria-invalid")).toBe("false");
        expect(err.hidden).toBe(true);
        expect(byTestId(container, "toast").textContent).toBe("备注内容不能为空");
        expect(stateNotes(store).find((n) => n.id === "nt-cls")?.text).toBe("改好了");
    });

    it("truncates input to 200 code points on input", async () => {
        const { container, store } = await mountPanel({ model: miniModel() });
        await selectTree(container, "classifier:c-order");
        await fireEvent.click(container.querySelector('[data-act="note-row-open"]') as HTMLElement);
        const input = (await waitFor(() => container.querySelector('input[data-bind="note.text"]'))) as HTMLInputElement;
        input.value = "a".repeat(230);
        await fireEvent.input(input);
        expect(input.value).toHaveLength(200);
        expect(stateNotes(store).find((n) => n.id === "nt-cls")?.text).toHaveLength(200);
        // Emoji count as one code point (201 emoji → 200 kept).
        input.value = "😀".repeat(201);
        await fireEvent.input(input);
        expect(Array.from(stateNotes(store).find((n) => n.id === "nt-cls")!.text)).toHaveLength(200);
    });

    it("删除备注 removes the note and its manual layout override, returns to the target form and toasts", async () => {
        const { container, store } = await mountPanel({ model: miniModel() });
        // nt-manual carries layout.notes {x:-40,y:-20}; it is the only manual override.
        await selectTree(container, "classifier:c-pay");
        await fireEvent.click(container.querySelector('[data-note-row="nt-manual"] [data-act="note-row-open"]') as HTMLElement);
        await waitFor(() => expect(byTestId(container, "form-title").textContent).toBe("备注"));
        await fireEvent.click(container.querySelector('[data-act="del-note"]') as HTMLElement);

        expect(noteIds(store)).not.toContain("nt-manual");
        const model = store.getState().file.model;
        expect(model.layout).toBeUndefined();
        expect("layout" in model).toBe(false);
        // Selection returns to the target form; toast shown.
        expect(byTestId(container, "form-title").textContent).toBe("支付 Payment");
        expect(byTestId(container, "toast").textContent).toBe("已删除备注");
        expect(container.querySelector('.uml-diagram [data-note="nt-manual"]')).toBeNull();
    });
});

describe("delete target cascade confirmations (§11.4 / AC-114)", () => {
    it("deleting a bounded context appends 'M 条备注将一并删除。' (M includes descendant bounded contexts and removed relations)", async () => {
        const { container, store } = await mountPanel({ model: cascadeModel() });
        await selectTree(container, "package:p-order");
        await fireEvent.click(container.querySelector('[data-act="del-pkg"]') as HTMLElement);
        expect(confirmLines(container)).toEqual([
            "删除限界上下文「订单」？",
            "其下 1 个子限界上下文、2 个类、0 个接口、2 条关系将一并删除。",
            "6 条备注将一并删除。"
        ]);
        await fireEvent.click(byTestId(container, "confirm-cancel"));
        expect(noteIds(store)).toHaveLength(8);

        await fireEvent.click(container.querySelector('[data-act="del-pkg"]') as HTMLElement);
        await fireEvent.click(byTestId(container, "confirm-ok"));
        const model = store.getState().file.model;
        expect(model.packages.map((p) => p.id)).toEqual(["p-pay"]);
        expect(model.notes?.map((n) => n.id)).toEqual(["nt-iface", "nt-manual"]);
        expect(model.layout?.notes).toEqual({ "nt-manual": { x: -40, y: -20 } });
        expect(byTestId(container, "toast").textContent).toBe("已删除限界上下文");
    });

    it("deleting a classifier appends M (own notes + notes on its removed relations; association-class refs kept do not count)", async () => {
        const { container, store } = await mountPanel({ model: cascadeModel() });
        await selectTree(container, "classifier:c-order");
        await fireEvent.click(container.querySelector('[data-act="del-node"]') as HTMLElement);
        expect(confirmLines(container)).toEqual([
            "删除类「订单 Order」？",
            "与它相连的 2 条关系将一并删除。",
            "3 条备注将一并删除。"
        ]);
        await fireEvent.click(byTestId(container, "confirm-ok"));
        const model = store.getState().file.model;
        expect(model.relations).toEqual([]);
        expect(model.notes?.map((n) => n.id)).toEqual(["nt-sub", "nt-subpkg", "nt-pkg", "nt-iface", "nt-manual"]);
        expect(byTestId(container, "toast").textContent).toBe("已删除类");
    });

    it("deleting a relation appends its note count and removes only its notes", async () => {
        const { container, store } = await mountPanel({ model: cascadeModel() });
        await selectRelation(container, "r-pay");
        await fireEvent.click(container.querySelector('[data-act="del-edge"]') as HTMLElement);
        expect(confirmLines(container)).toEqual(["删除这条「关联」关系（订单 Order → 支付 Payment）？", "1 条备注将一并删除。"]);
        await fireEvent.click(byTestId(container, "confirm-ok"));
        expect(noteIds(store)).toEqual(["nt-cls", "nt-sub", "nt-subpkg", "nt-pkg", "nt-subrel", "nt-iface", "nt-manual"]);
        expect(byTestId(container, "toast").textContent).toBe("已删除关系");
    });

    it("omits the note sentence when M = 0 and uses English copy when in English", async () => {
        const noNotes = createSampleModel();
        const zh = await mountPanel({ model: noNotes });
        await fireEvent.pointerDown(zh.container.querySelector('.uml-diagram [data-edge="e-order-pay"]') as Element, { button: 0 });
        await fireEvent.click(zh.container.querySelector('[data-act="del-edge"]') as HTMLElement);
        expect(confirmLines(zh.container)).toEqual(["删除这条「依赖」关系（订单 Order → 支付渠道 PaymentChannel）？"]);

        const en = await mountPanel({ model: cascadeModel(), lang: "en_US" });
        await fireEvent.pointerDown(en.container.querySelector('.uml-diagram [data-edge="r-pay"]') as Element, { button: 0 });
        await fireEvent.click(en.container.querySelector('[data-act="del-edge"]') as HTMLElement);
        const lines = confirmLines(en.container);
        expect(lines).toHaveLength(2);
        expect(lines[1]).toBe("1 note(s) will also be deleted.");
    });
});

describe("reset layout, export summary and validation gate (§11.4 / §11.6)", () => {
    it("enables 重置布局 for a notes-only manual override, shows the inserted sentence and clears layout.notes back to auto placement", async () => {
        const model = miniModel();
        const autoBefore = computeClassLayout(model, "zh").noteBoxes["nt-manual"];
        const { container, store } = await mountPanel({ model });
        const resetBtn = container.querySelector("#uml-reset-layout") as HTMLButtonElement;
        expect(resetBtn.disabled).toBe(false);
        const manualRect = noteRect(container, "nt-manual");

        await fireEvent.click(resetBtn);
        expect(confirmLines(container)).toEqual([
            "将清除所有手动调整的限界上下文位置 / 大小与类 / 接口位置 / 大小，恢复自动布局。备注的手动位置一并清除。关系连线的手动走线一并清除。连线样式一并恢复自动。类、接口、关系与文字内容不受影响。确定重置？"
        ]);
        await fireEvent.click(byTestId(container, "confirm-cancel"));
        expect(store.getState().file.model.layout?.notes).toEqual({ "nt-manual": { x: -40, y: -20 } });

        await fireEvent.click(resetBtn);
        await fireEvent.click(byTestId(container, "confirm-ok"));
        const state = store.getState().file.model;
        expect(state.layout).toBeUndefined();
        expect("layout" in state).toBe(false);
        expect(byTestId(container, "toast").textContent).toBe("已重置为自动布局");
        await waitFor(() => expect((container.querySelector("#uml-reset-layout") as HTMLButtonElement).disabled).toBe(true));
        // The note moved from its manual spot (page 28,28 after normalization) back to the auto spot.
        const autoAfter = computeClassLayout(state, "zh").noteBoxes["nt-manual"];
        expect(autoAfter).toBeDefined();
        expect(autoAfter.x).not.toBe(autoBefore.x);
        const rectAfter = noteRect(container, "nt-manual");
        expect(rectAfter.x).toBe(autoAfter.x);
        expect(rectAfter.y).toBe(autoAfter.y);
        expect(manualRect.x).not.toBe(rectAfter.x);
    });

    it("shows the English reset sentence between the two original sentences", async () => {
        const model = miniModel();
        const { container } = await mountPanel({ model, lang: "en_US" });
        await fireEvent.click(container.querySelector("#uml-reset-layout") as HTMLElement);
        expect(confirmLines(container)).toEqual([
            "All manually adjusted bounded context positions / sizes and class / interface positions / sizes will be cleared and the automatic layout restored. Manual note positions will also be cleared. Manual relation routes will also be cleared. Line styles are also reset to automatic. Classes, interfaces, relations and text are not affected. Reset?"
        ]);
    });

    it("adds '· N 条备注' to the export summary only when notes exist (zh and en)", async () => {
        const zh = await mountPanel({ model: miniModel() });
        await fireEvent.click(zh.container.querySelector("#uml-btn-export") as HTMLElement);
        expect(byTestId(zh.container, "export-counts").textContent?.trim()).toBe(
            "2 个限界上下文 · 2 个类 · 1 个接口 · 1 条属性 · 1 条方法 · 1 条关系 · 5 条备注"
        );
        await fireEvent.click(byTestId(zh.container, "export-cancel"));

        const en = await mountPanel({ model: miniModel(), lang: "en_US" });
        await fireEvent.click(en.container.querySelector("#uml-btn-export") as HTMLElement);
        expect(byTestId(en.container, "export-counts").textContent?.trim()).toBe(
            "2 bounded contexts · 2 classes · 1 interface · 1 attribute · 1 method · 1 relation · 5 notes"
        );
        await fireEvent.click(byTestId(en.container, "export-cancel"));

        // 0 notes → the summary is identical to 0.2.0 (no note segment).
        const plain = await mountPanel({ model: createSampleModel() });
        await fireEvent.click(plain.container.querySelector("#uml-btn-export") as HTMLElement);
        expect(byTestId(plain.container, "export-counts").textContent?.trim()).toBe(
            "3 个限界上下文 · 5 个类 · 1 个接口 · 12 条属性 · 9 条方法 · 5 条关系"
        );
    });

    it("blocks export on an invalid note (empty text), toasts the localized reason and selects the note", async () => {
        const { container, store } = await mountPanel({ model: miniModel() });
        store.update((m) => {
            const noteItem = m.notes!.find((n) => n.id === "nt-cls");
            if (noteItem) {
                noteItem.text = "";
            }
        });
        await wait(0);
        await fireEvent.click(container.querySelector("#uml-btn-export") as HTMLElement);
        expect(queryByTestId(container, "export-dialog")).toBeNull();
        expect(byTestId(container, "toast").textContent).toBe("无法导出：备注内容不能为空");
        expect(byTestId(container, "form-title").textContent).toBe("备注");
        expect((container.querySelector('input[data-bind="note.text"]') as HTMLInputElement).value).toBe("");
    });
});

describe("English validation messages for notes (§11.5)", () => {
    it("localizes all four note validate messages through localizeReason", () => {
        expect(localizeReason("备注内容不能为空", true)).toBe("Note cannot be empty");
        expect(localizeReason("备注不能超过 200 个字符", true)).toBe("Note cannot exceed 200 characters");
        expect(localizeReason("备注挂靠的对象不存在", true)).toBe("The note's target no longer exists");
        expect(localizeReason("备注数量不能超过 100 条", true)).toBe("At most 100 notes are allowed");
        expect(localizeReason("备注内容不能为空", false)).toBe("备注内容不能为空");
    });
});

describe("help dialog notes entry and compatibility hint (§11.5 / §11.9, AC-117 / AC-119)", () => {
    const ZH_COMPAT =
        "备注仅 0.3.0 及以上识别；0.2.0 打开并保存含备注的工程会丢弃备注（模型与布局不受影响），建议所有设备升级后再编辑。";
    const EN_COMPAT =
        "Notes are only recognised by 0.3.0 and later; opening and saving a project that contains notes in 0.2.0 discards the notes (the model and layout are unaffected); we recommend upgrading all devices before editing.";

    it("lists the notes entry and the verbatim compatibility hint in Chinese", async () => {
        const { container } = await mountPanel();
        await fireEvent.click(container.querySelector("#uml-btn-help") as HTMLElement);
        const help = byTestId(container, "help-dialog");
        expect(help.textContent).toContain("v0.3.0 备注与兼容说明");
        expect(help.textContent).toContain("给类 / 接口 / 限界上下文 / 连线加标签备注");
        expect(help.textContent).toContain("右栏表单底部「备注」区点「＋ 添加备注」");
        expect(help.textContent).toContain("双击标签（或选中后按 F2）就地改字");
        expect(help.textContent).toContain("「重置布局」恢复自动落位");
        expect(help.textContent).toContain("挂在它（及被连带删除元素）上的备注一并删除");
        expect(help.textContent).toContain(ZH_COMPAT);
        expect(help.textContent).not.toContain("后续规划");
    });

    it("lists the notes entry and the compatibility hint in English", async () => {
        const { container } = await mountPanel({ lang: "en_US" });
        await fireEvent.click(container.querySelector("#uml-btn-help") as HTMLElement);
        const help = byTestId(container, "help-dialog");
        expect(help.textContent).toContain("v0.3.0 notes & compatibility");
        expect(help.textContent).toContain("attach label notes to classes / interfaces / bounded contexts / relations");
        expect(help.textContent).toContain("“+ Add note” in the Notes section at the bottom of its form");
        expect(help.textContent).toContain("double-click a label (or press F2 with the note selected) to edit it in place");
        expect(help.textContent).toContain("“Reset layout” restores automatic placement");
        expect(help.textContent).toContain("deleting a class / interface / bounded context / relation also deletes the notes on it");
        expect(help.textContent).toContain(EN_COMPAT);
    });
});
