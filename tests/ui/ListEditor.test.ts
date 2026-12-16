import { fireEvent, render, within } from "@testing-library/svelte";
import { tick } from "svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ListEditor from "@/ui/ListEditor.svelte";
import { flush, useZh } from "./helpers";

function mountList(initial: string[] = []) {
    const onToast = vi.fn();
    const onChangeSpy = vi.fn();
    const props = {
        field: "attributes",
        label: "聚合根属性",
        example: "如：status: OrderStatus",
        hint: "仅记录在模型中，不进入图",
        values: initial,
        onChange: (next: string[]) => {
            onChangeSpy(next);
            void rerender({ values: next });
        },
        onToast
    };
    const { rerender, container } = render(ListEditor, { props });
    const root = container.querySelector('[data-testid="list-editor-attributes"]') as HTMLElement;
    const quick = () => root.querySelector('input[data-role="quick"]') as HTMLInputElement;
    const inline = (index: number) => root.querySelector(`input[data-role="inline"][data-idx="${index}"]`) as HTMLInputElement;
    const rows = () => Array.from(root.querySelectorAll('input[data-role="inline"]')) as HTMLInputElement[];
    const count = () => (root.querySelector('[data-testid="list-count-attributes"]') as HTMLElement).textContent?.trim();
    const buttons = (index: number) => {
        const row = root.querySelector(`[data-testid="list-row-attributes-${index}"]`) as HTMLElement;
        return Array.from(row.querySelectorAll("button")) as HTMLButtonElement[];
    };
    return { root, quick, inline, rows, count, buttons, onToast, onChangeSpy, rerender };
}

describe("ListEditor (attributes / methods quick entry, product v4 §2.5)", () => {
    beforeEach(() => {
        useZh();
    });

    it("Enter in the quick input appends a trimmed entry, clears it, keeps focus and shows a toast", async () => {
        const list = mountList(["id: OrderId"]);
        const quick = list.quick();
        quick.focus();
        await fireEvent.input(quick, { target: { value: "  status: OrderStatus  " } });
        await fireEvent.keyDown(quick, { key: "Enter" });
        await flush();

        expect(list.onChangeSpy).toHaveBeenLastCalledWith(["id: OrderId", "status: OrderStatus"]);
        expect(list.onToast).toHaveBeenCalledWith("已添加");
        expect(list.quick().value).toBe("");
        expect(document.activeElement).toBe(list.quick());
        expect(list.count()).toBe("2");
        expect(list.rows().map((input) => input.value)).toEqual(["id: OrderId", "status: OrderStatus"]);
    });

    it("supports continuous entry: pressing Enter repeatedly adds one entry each time", async () => {
        const list = mountList([]);
        for (const value of ["a: int", "b: string", "c: bool"]) {
            const quick = list.quick();
            quick.focus();
            await fireEvent.input(quick, { target: { value } });
            await fireEvent.keyDown(quick, { key: "Enter" });
            await flush();
            expect(list.quick().value).toBe("");
            expect(document.activeElement).toBe(list.quick());
        }
        expect(list.onChangeSpy).toHaveBeenLastCalledWith(["a: int", "b: string", "c: bool"]);
        expect(list.onToast).toHaveBeenCalledTimes(3);
    });

    it("ignores Enter on empty or whitespace-only input", async () => {
        const list = mountList(["a"]);
        await fireEvent.input(list.quick(), { target: { value: "   " } });
        await fireEvent.keyDown(list.quick(), { key: "Enter" });
        await flush();
        expect(list.onChangeSpy).not.toHaveBeenCalled();
        expect(list.onToast).not.toHaveBeenCalled();
    });

    it("does not treat Enter during IME composition as a submit", async () => {
        const list = mountList([]);
        await fireEvent.input(list.quick(), { target: { value: "订单状态" } });
        await fireEvent.keyDown(list.quick(), { key: "Enter", isComposing: true });
        await flush();
        expect(list.onChangeSpy).not.toHaveBeenCalled();
    });

    it("adds one entry with the + button; clicking it on an empty input just focuses the quick input", async () => {
        const list = mountList([]);
        const add = within(list.root).getByTitle("添加（Enter）");
        await fireEvent.click(add);
        expect(document.activeElement).toBe(list.quick());
        expect(list.onChangeSpy).not.toHaveBeenCalled();

        await fireEvent.input(list.quick(), { target: { value: "total: Money" } });
        await fireEvent.click(add);
        await flush();
        expect(list.onChangeSpy).toHaveBeenLastCalledWith(["total: Money"]);
        expect(list.onToast).toHaveBeenCalledWith("已添加");
    });

    it("splits pasted multi-line text into a batch, ignoring blank lines", async () => {
        const list = mountList(["id: OrderId"]);
        const quick = list.quick();
        quick.focus();
        await fireEvent.paste(quick, {
            clipboardData: { getData: () => "status: OrderStatus\n\n  totalAmount: Money  \r\npaid: bool\n" }
        });
        await flush();

        expect(list.onChangeSpy).toHaveBeenLastCalledWith([
            "id: OrderId",
            "status: OrderStatus",
            "totalAmount: Money",
            "paid: bool"
        ]);
        expect(list.onToast).toHaveBeenCalledWith("已添加 3 条");
        expect(list.quick().value).toBe("");
        expect(document.activeElement).toBe(list.quick());
    });

    it("includes a prefix already typed in the quick input when pasting multiple lines", async () => {
        const list = mountList([]);
        const quick = list.quick();
        await fireEvent.input(quick, { target: { value: "prefix: int" } });
        await fireEvent.paste(quick, { clipboardData: { getData: () => "second: int\nthird: int" } });
        await flush();

        expect(list.onChangeSpy).toHaveBeenLastCalledWith(["prefix: int", "second: int", "third: int"]);
        expect(list.onToast).toHaveBeenCalledWith("已添加 3 条");
        expect(list.quick().value).toBe("");
    });

    it("leaves single-line pastes to the native input (no batch append)", async () => {
        const list = mountList([]);
        const quick = list.quick();
        await fireEvent.input(quick, { target: { value: "only" } });
        await fireEvent.paste(quick, { clipboardData: { getData: () => "one line" } });
        await flush();
        expect(list.onChangeSpy).not.toHaveBeenCalled();
    });

    it("edits a row in place on input", async () => {
        const list = mountList(["a: int", "b: int"]);
        await fireEvent.input(list.inline(1), { target: { value: "b: long" } });
        await flush();
        expect(list.onChangeSpy).toHaveBeenLastCalledWith(["a: int", "b: long"]);
    });

    it("Enter inside a row inserts an empty row right below and focuses it", async () => {
        const list = mountList(["a: int", "b: int"]);
        const row = list.inline(0);
        row.focus();
        await fireEvent.keyDown(row, { key: "Enter" });
        await tick();
        await flush();

        expect(list.onChangeSpy).toHaveBeenLastCalledWith(["a: int", "", "b: int"]);
        await tick();
        expect(document.activeElement).toBe(list.inline(1));
        expect((document.activeElement as HTMLInputElement).value).toBe("");
    });

    it("Enter on an already-empty row is ignored", async () => {
        const list = mountList(["a: int", ""]);
        const row = list.inline(1);
        row.focus();
        await fireEvent.keyDown(row, { key: "Enter" });
        await flush();
        expect(list.onChangeSpy).not.toHaveBeenCalled();
    });

    it("Backspace on an empty row deletes it and moves focus to the previous row", async () => {
        const list = mountList(["a: int", "", "b: int"]);
        const row = list.inline(1);
        row.focus();
        await fireEvent.keyDown(row, { key: "Backspace" });
        await tick();
        await flush();
        await tick();

        expect(list.onChangeSpy).toHaveBeenLastCalledWith(["a: int", "b: int"]);
        expect(document.activeElement).toBe(list.inline(0));
    });

    it("Backspace on the first empty row deletes it and returns focus to the quick input", async () => {
        const list = mountList(["", "b: int"]);
        const row = list.inline(0);
        row.focus();
        await fireEvent.keyDown(row, { key: "Backspace" });
        await tick();
        await flush();
        await tick();

        expect(list.onChangeSpy).toHaveBeenLastCalledWith(["b: int"]);
        expect(document.activeElement).toBe(list.quick());
    });

    it("Backspace inside a non-empty row edits text as usual (does not delete the row)", async () => {
        const list = mountList(["abc"]);
        await fireEvent.keyDown(list.inline(0), { key: "Backspace" });
        await flush();
        expect(list.onChangeSpy).not.toHaveBeenCalled();
    });

    it("reorders rows with ↑ / ↓ and disables the edge buttons", async () => {
        const list = mountList(["a", "b", "c"]);
        expect(list.buttons(0)[0].disabled).toBe(true);
        expect(list.buttons(0)[1].disabled).toBe(false);
        expect(list.buttons(2)[0].disabled).toBe(false);
        expect(list.buttons(2)[1].disabled).toBe(true);

        await fireEvent.click(list.buttons(0)[1]);
        await flush();
        expect(list.onChangeSpy).toHaveBeenLastCalledWith(["b", "a", "c"]);

        await fireEvent.click(list.buttons(2)[0]);
        await flush();
        expect(list.onChangeSpy).toHaveBeenLastCalledWith(["b", "c", "a"]);
    });

    it("removes a row with ✕", async () => {
        const list = mountList(["a", "b", "c"]);
        await fireEvent.click(list.buttons(1)[2]);
        await flush();
        expect(list.onChangeSpy).toHaveBeenLastCalledWith(["a", "c"]);
        expect(list.count()).toBe("2");
    });

    it("shows an advisory (non-blocking, non-truncating) warning above 80 characters", async () => {
        const long = "x".repeat(81);
        const exactly80 = "y".repeat(80);
        const list = mountList([exactly80]);
        expect(list.root.querySelector('[data-testid="list-warn-attributes"]')).toBeNull();

        await fireEvent.input(list.inline(0), { target: { value: long } });
        await flush();
        expect(list.onChangeSpy).toHaveBeenLastCalledWith([long]);
        expect(list.root.querySelector('[data-testid="list-warn-attributes"]')?.textContent).toContain("超过 80 个字符");
    });
});
