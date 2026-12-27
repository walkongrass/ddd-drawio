import { fireEvent, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildClassDiagramXml } from "@/model/drawio/classDiagram";
import { validateClassXml } from "@/model/drawio/classValidateXml";
import { createSampleModel } from "@/model/uml/sample";
import type { Model } from "@/model/uml/types";
import { nestedModel } from "../model/drawio/umlFixtures";
import { byTestId, mountPanel, queryByTestId, wait } from "./helpers";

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

async function dblClick(target: Element, clientX = 0, clientY = 0): Promise<void> {
    clock += 10000;
    await press(target, clientX, clientY);
    clock += 120;
    await press(target, clientX, clientY);
    clock += 10000;
}

function memberHit(container: HTMLElement, key: string): Element {
    const el = container.querySelector(`[data-member-hit="${key}"]`);
    if (!el) {
        throw new Error(`member hit ${key} not found`);
    }
    return el;
}

function memberInput(container: HTMLElement): HTMLInputElement | null {
    return container.querySelector("#inline-member");
}

function memberWrap(container: HTMLElement): HTMLElement | null {
    return container.querySelector("#inline-member-wrap") as HTMLElement | null;
}

async function openMember(container: HTMLElement, key: string): Promise<HTMLInputElement> {
    await dblClick(memberHit(container, key), 10, 10);
    await waitFor(() => expect(memberInput(container)).not.toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(memberInput(container)));
    return memberInput(container) as HTMLInputElement;
}

function nodeBox(container: HTMLElement, id: string): { x: number; y: number; w: number; h: number } {
    const el = container.querySelector(`.uml-diagram [data-node="${id}"]`) as Element;
    const m = /translate\(([-0-9.]+),([-0-9.]+)\)/.exec(el.getAttribute("transform") ?? "");
    const rect = el.querySelector(".uml-nd-box") as Element;
    return { x: Number(m![1]), y: Number(m![2]), w: Number(rect.getAttribute("width")), h: Number(rect.getAttribute("height")) };
}

function pkgBox(container: HTMLElement, pid: string): { x: number; y: number; w: number; h: number } {
    const el = container.querySelector(`.uml-pkg-frame[data-pkg="${pid}"] .uml-pkg-box`) as Element;
    return { x: Number(el.getAttribute("x")), y: Number(el.getAttribute("y")), w: Number(el.getAttribute("width")), h: Number(el.getAttribute("height")) };
}

function attrsOf(container: HTMLElement, id: string): string[] {
    return Array.from(container.querySelectorAll(`.uml-diagram [data-node="${id}"] text`))
        .map((el) => (el.textContent ?? "").trim())
        .filter((text) => text !== "");
}

describe("member heat zones and inline input (v0.2.0 §10.11 / AC-98, AC-102)", () => {
    it("renders attribute / method heat areas above the member text and below the ＋ handle", async () => {
        const { container } = await mountPanel({ model: createSampleModel() });
        // Class n-product: box 185×102, header 30, attrH 54 (3 rows), methH 18 (1 row).
        const attrCls = memberHit(container, "node:n-product|attributes");
        expect([attrCls.getAttribute("x"), attrCls.getAttribute("y"), attrCls.getAttribute("width"), attrCls.getAttribute("height")]).toEqual([
            "1.5",
            "31.5",
            "182",
            "53.5"
        ]);
        const methCls = memberHit(container, "node:n-product|methods");
        expect([methCls.getAttribute("x"), methCls.getAttribute("y"), methCls.getAttribute("width"), methCls.getAttribute("height")]).toEqual([
            "1.5",
            "85",
            "182",
            "15.5"
        ]);
        // Interface n-channel: box 340×94, header 44, attrH 14 (empty narrow band), methH 36 (2 rows).
        const attrIface = memberHit(container, "node:n-channel|attributes");
        expect([attrIface.getAttribute("x"), attrIface.getAttribute("y"), attrIface.getAttribute("width"), attrIface.getAttribute("height")]).toEqual([
            "1.5",
            "45.5",
            "337",
            "13.5"
        ]);
        const methIface = memberHit(container, "node:n-channel|methods");
        expect([methIface.getAttribute("x"), methIface.getAttribute("y"), methIface.getAttribute("width"), methIface.getAttribute("height")]).toEqual([
            "1.5",
            "59",
            "337",
            "33.5"
        ]);
        expect(attrCls.getAttribute("fill")).toBe("transparent");
        // Heat rects are painted after the member text and before the ＋ handle.
        const node = container.querySelector('.uml-diagram [data-node="n-product"]') as Element;
        const lastText = Array.from(node.querySelectorAll("text")).pop() as Element;
        const dot = node.querySelector(".uml-lnk-dot") as Element;
        expect(lastText.compareDocumentPosition(attrCls) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(attrCls.compareDocumentPosition(dot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        // First press on a section still selects the node (ordinary pointerdown).
        await press(attrCls, 10, 10);
        expect(byTestId(container, "form-title").textContent).toBe("商品 Product");
        expect(memberInput(container)).toBeNull();
    });

    it("double-clicking the attribute section opens #inline-member on the new trailing placeholder row; the box and parent bounded context grow live (+18px); nothing is saved until close", async () => {
        const { container, store, plugin } = await mountPanel({ model: createSampleModel(), debounceMs: 5 });
        const input = await openMember(container, "node:n-product|attributes");

        expect(input.getAttribute("data-member-node")).toBe("n-product");
        expect(input.getAttribute("data-member-list")).toBe("attributes");
        expect(input.getAttribute("aria-label")).toBe("新增属性");
        expect(input.getAttribute("placeholder")).toBe("- id: UUID");
        expect(input.value).toBe("");
        expect(memberWrap(container)!.classList.contains("list-attributes")).toBe(true);
        // Placeholder row (4th attribute row, index 3): rowY = 30 + 3×18 = 84 → top = 62 + 84 + 0.5 = 146.5;
        // left = 402 + 4 = 406; width = 185 − 8 = 177; height = 18 + 1 = 19; font 11.5.
        const wrap = memberWrap(container)!;
        expect([wrap.style.left, wrap.style.top, wrap.style.width, wrap.style.height]).toEqual(["406px", "146.5px", "177px", "19px"]);
        expect(input.style.fontSize).toBe("11.5px");
        // Live growth: class box 102 → 120 (+18; empty → row adds 18 for the trailing placeholder);
        // parent package natural height 152 → 170.
        expect(nodeBox(container, "n-product").h).toBe(120);
        expect(pkgBox(container, "pkg-product").h).toBe(170);
        // Draft only: the store model and the right-panel count still show the 3 committed attributes.
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-product")!.attributes).toHaveLength(3);
        expect(container.querySelector('[data-count="attributes"]')?.textContent?.trim()).toBe("3");
        await wait(30);
        expect(plugin.saveCalls).toBe(0);

        // Esc discards the placeholder: box and package shrink back, store untouched, no save.
        await fireEvent.keyDown(input, { key: "Escape" });
        expect(memberInput(container)).toBeNull();
        expect(nodeBox(container, "n-product").h).toBe(102);
        expect(pkgBox(container, "pkg-product").h).toBe(152);
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-product")!.attributes).toHaveLength(3);
        await wait(30);
        expect(plugin.saveCalls).toBe(0);
    });

    it("empty attribute section (narrow 14px band) grows +4px; interface placeholders / aria follow kind and section", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        // Interface n-channel attributes: currently empty (attrH 14, box 94 tall).
        let input = await openMember(container, "node:n-channel|attributes");
        expect(input.getAttribute("aria-label")).toBe("新增属性");
        expect(input.getAttribute("placeholder")).toBe("- timeout: int");
        // attrH 14 → 18 (+4) → box 44 + 18 + 36 = 98; placeholder is row 0: rowY = 44 → top = 62 + 44 + 0.5 = 106.5.
        expect(nodeBox(container, "n-channel").h).toBe(98);
        expect(pkgBox(container, "pkg-pay").h).toBe(340);
        const wrap = memberWrap(container)!;
        expect([wrap.style.left, wrap.style.top, wrap.style.width, wrap.style.height]).toEqual(["649px", "106.5px", "332px", "19px"]);
        expect(wrap.classList.contains("list-attributes")).toBe(true);
        await fireEvent.keyDown(input, { key: "Escape" });
        expect(nodeBox(container, "n-channel").h).toBe(94);
        expect(pkgBox(container, "pkg-pay").h).toBe(336);

        // Interface methods: 2 rows → placeholder is row 2: rowY = 44 + 14 + 2×18 = 94 → top = 62 + 94 + 0.5 = 156.5;
        // methods 36 → 54 (+18) → box 44 + 14 + 54 = 112; class list-methods gets the pale blue background class.
        input = await openMember(container, "node:n-channel|methods");
        expect(input.getAttribute("aria-label")).toBe("新增方法");
        expect(input.getAttribute("placeholder")).toBe("+ pay(amount: Money): Result");
        const wrap2 = memberWrap(container)!;
        expect([wrap2.style.left, wrap2.style.top, wrap2.style.width, wrap2.style.height]).toEqual(["649px", "156.5px", "332px", "19px"]);
        expect(wrap2.classList.contains("list-methods")).toBe(true);
        expect(nodeBox(container, "n-channel").h).toBe(112);
        await fireEvent.keyDown(input, { key: "Escape" });

        // Class methods placeholder: n-product methods (1 row) → placeholder row 1: rowY = 30 + 54 + 18 = 102 → top = 164.5.
        input = await openMember(container, "node:n-product|methods");
        expect(input.getAttribute("placeholder")).toBe("+ total(): Money");
        const wrap3 = memberWrap(container)!;
        expect([wrap3.style.left, wrap3.style.top, wrap3.style.width, wrap3.style.height]).toEqual(["406px", "164.5px", "177px", "19px"]);
        expect(nodeBox(container, "n-product").h).toBe(120);
        await fireEvent.keyDown(input, { key: "Escape" });
        expect(nodeBox(container, "n-product").h).toBe(102);
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-channel")!.attributes).toHaveLength(0);
    });

    it("nested bounded contexts: the new placeholder row grows every ancestor bounded context live", async () => {
        const model = nestedModel();
        const { container } = await mountPanel({ model });
        expect(nodeBox(container, "n-order").h).toBe(102);
        expect(pkgBox(container, "p-aggregate").h).toBe(262);
        expect(pkgBox(container, "p-order").h).toBe(536);
        expect(pkgBox(container, "p-platform").h).toBe(668);
        const input = await openMember(container, "node:n-order|attributes");
        expect(nodeBox(container, "n-order").h).toBe(120);
        expect(pkgBox(container, "p-aggregate").h).toBe(280);
        expect(pkgBox(container, "p-order").h).toBe(554);
        expect(pkgBox(container, "p-platform").h).toBe(686);
        await fireEvent.keyDown(input, { key: "Escape" });
        expect(pkgBox(container, "p-platform").h).toBe(668);
    });
});

describe("inline member entry flow (AC-99, AC-100)", () => {
    it("Enter commits a non-empty row, replaces the placeholder, appends the next placeholder and keeps focus for continuous entry; close persists all rows in one save and syncs form / export", async () => {
        const { container, store, plugin } = await mountPanel({ model: createSampleModel(), debounceMs: 5 });
        const input = await openMember(container, "node:n-product|attributes");
        const wrap = memberWrap(container)!;

        input.value = "  - desc: String  ";
        await fireEvent.keyDown(input, { key: "Enter" });
        // Row committed (trimmed, verbatim otherwise), next placeholder at row 4: rowY = 30 + 4×18 = 102 → top = 164.5.
        expect(memberInput(container)).toBe(input);
        expect(document.activeElement).toBe(input);
        expect(input.value).toBe("");
        expect(wrap.style.top).toBe("164.5px");
        // 3 originals + 1 committed + 1 placeholder = 5 rows → height 30 + 90 + 18 = 138.
        expect(nodeBox(container, "n-product").h).toBe(138);
        expect(pkgBox(container, "pkg-product").h).toBe(188);
        // Still a draft: the store model still has 3 attributes; right-panel list/count not updated yet.
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-product")!.attributes).toHaveLength(3);
        expect(container.querySelector('[data-count="attributes"]')?.textContent?.trim()).toBe("3");
        expect(plugin.saveCalls).toBe(0);

        // Second row committed with Enter, then a third typed value abandoned with Esc.
        input.value = "  - stock: int  ";
        await fireEvent.keyDown(input, { key: "Enter" });
        expect(nodeBox(container, "n-product").h).toBe(156);
        input.value = "- discarded: int";
        await fireEvent.keyDown(input, { key: "Escape" });
        expect(memberInput(container)).toBeNull();

        // Closing persisted both committed rows in one update; the discarded current value is gone;
        // the trailing placeholder is removed and the box height reflects the 2 new rows (5 total).
        const state = store.getState().file.model;
        const node = state.classifiers.find((c) => c.id === "n-product")!;
        expect(node.attributes.map((line) => line.text)).toEqual(["- id: UUID", "- name: String", "- price: Money", "- desc: String", "- stock: int"]);
        expect(new Set(node.attributes.map((line) => line.id)).size).toBe(5);
        expect(nodeBox(container, "n-product").h).toBe(138);
        expect(pkgBox(container, "pkg-product").h).toBe(188);

        // Right panel list + count, preview texts and export sync after close.
        expect(container.querySelector('[data-count="attributes"]')?.textContent?.trim()).toBe("5");
        const rowValues = Array.from(container.querySelectorAll('.uml-fbody .uml-iinput[data-role="inline"][data-list="attributes"]')).map((el) => (el as HTMLInputElement).value);
        expect(rowValues).toContain("- desc: String");
        expect(rowValues).toContain("- stock: int");
        const previewTexts = attrsOf(container, "n-product");
        expect(previewTexts).toContain("- desc: String");
        expect(previewTexts).toContain("- stock: int");
        const xml = buildClassDiagramXml(state, { lang: "zh", modified: "2026-12-16T08:30:00.000Z" }).xml;
        expect(validateClassXml(xml)).toEqual([]);
        expect(xml).toContain('value="- desc: String"');
        expect(xml).toContain('value="- stock: int"');
        expect(xml).not.toContain("discarded");
        // Class cell height follows the content: 30 + 5×18 + 18 = 138.
        expect(xml).toMatch(/<mxCell id="node-n-product" [^>]*vertex="1" parent="pkg-pkg-product">\s*<mxGeometry x="16" y="34" width="\d+" height="138" as="geometry" \/>/);

        await waitFor(() => expect((plugin.files["projects/prj-legacy.json"] as { model: Model }).model.classifiers.find((c) => c.id === "n-product")!.attributes).toHaveLength(5));
        expect(plugin.saveCalls).toBe(1);
    });

    it("an empty Enter closes without adding a row and saves nothing when nothing was committed", async () => {
        const { container, store, plugin } = await mountPanel({ model: createSampleModel(), debounceMs: 5 });
        const input = await openMember(container, "node:n-product|attributes");
        input.value = "   ";
        await fireEvent.keyDown(input, { key: "Enter" });
        expect(memberInput(container)).toBeNull();
        expect(nodeBox(container, "n-product").h).toBe(102);
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-product")!.attributes).toHaveLength(3);
        await wait(30);
        expect(plugin.saveCalls).toBe(0);
    });

    it("blur with content commits the current row and closes; blur with an empty value only removes the placeholder (committed drafts still saved)", async () => {
        const { container, store, plugin } = await mountPanel({ model: createSampleModel(), debounceMs: 5 });

        // Blur with content.
        let input = await openMember(container, "node:n-product|attributes");
        input.value = " - viaBlur: int ";
        await fireEvent.blur(input);
        expect(memberInput(container)).toBeNull();
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-product")!.attributes.map((l) => l.text)).toEqual([
            "- id: UUID",
            "- name: String",
            "- price: Money",
            "- viaBlur: int"
        ]);
        expect(nodeBox(container, "n-product").h).toBe(120);
        await waitFor(() => expect(plugin.saveCalls).toBe(1));

        // Enter commits one row; then blur with whitespace closes and persists the committed row only.
        input = await openMember(container, "node:n-product|methods");
        input.value = "+ extra(): void";
        await fireEvent.keyDown(input, { key: "Enter" });
        input.value = "   ";
        await fireEvent.blur(input);
        expect(memberInput(container)).toBeNull();
        const methods = store.getState().file.model.classifiers.find((c) => c.id === "n-product")!.methods;
        expect(methods.map((l) => l.text)).toEqual(["+ isAvailable(): boolean", "+ extra(): void"]);
        expect(nodeBox(container, "n-product").h).toBe(138); // 30 + 72 + 36
        await waitFor(() => expect(plugin.saveCalls).toBe(2));

        // Blur with empty value right after opening: nothing committed, nothing saved.
        const callsBefore = plugin.saveCalls;
        input = await openMember(container, "node:n-product|attributes");
        input.value = "";
        await fireEvent.blur(input);
        expect(memberInput(container)).toBeNull();
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-product")!.attributes).toHaveLength(4);
        await wait(30);
        expect(plugin.saveCalls).toBe(callsBefore);
    });

    it("Esc discards only the uncommitted current row and keeps earlier Enter-committed rows (single save on close)", async () => {
        const { container, store, plugin } = await mountPanel({ model: createSampleModel(), debounceMs: 5 });
        const input = await openMember(container, "node:n-product|methods");
        input.value = "+ kept(): void";
        await fireEvent.keyDown(input, { key: "Enter" });
        input.value = "+ dropped(): void";
        await fireEvent.keyDown(input, { key: "Escape" });
        expect(memberInput(container)).toBeNull();
        const methods = store.getState().file.model.classifiers.find((c) => c.id === "n-product")!.methods;
        expect(methods.map((l) => l.text)).toEqual(["+ isAvailable(): boolean", "+ kept(): void"]);
        expect(nodeBox(container, "n-product").h).toBe(120);
        expect(container.querySelector('[data-count="methods"]')?.textContent?.trim()).toBe("2");
        await waitFor(() => expect(plugin.saveCalls).toBe(1));
    });

    it("IME composition: Enter / Esc while composing neither commit nor close; a normal Enter commits afterwards", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        const input = await openMember(container, "node:n-product|attributes");
        input.value = "- 拼音: Type";
        await fireEvent.keyDown(input, { key: "Enter", isComposing: true });
        expect(memberInput(container)).toBe(input);
        await fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
        expect(memberInput(container)).toBe(input);
        await fireEvent.keyDown(input, { key: "Escape", isComposing: true });
        expect(memberInput(container)).toBe(input);
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-product")!.attributes).toHaveLength(3);

        await fireEvent.keyDown(input, { key: "Enter" });
        expect(input.value).toBe("");
        await fireEvent.keyDown(input, { key: "Escape" });
        expect(memberInput(container)).toBeNull();
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-product")!.attributes.map((l) => l.text)).toContain("- 拼音: Type");
    });
});

describe("inline member isolation and interop (AC-98, AC-101, AC-103)", () => {
    it("double-clicking the attribute vs method section opens only that section's input; blank inside a bounded context still opens the create menu; body / divider / relation never open inline editors", async () => {
        const model = createSampleModel();
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, 1029, 394);
        const svg = container.querySelector(".uml-diagram") as Element;

        // Attributes zone → attributes input only.
        let input = await openMember(container, "node:n-product|attributes");
        expect(input.getAttribute("data-member-list")).toBe("attributes");
        expect(container.querySelector("#inline-rename")).toBeNull();
        await fireEvent.keyDown(input, { key: "Escape" });

        // Methods zone → methods input only.
        input = await openMember(container, "node:n-product|methods");
        expect(input.getAttribute("data-member-list")).toBe("methods");
        expect(container.querySelector("#inline-rename")).toBeNull();
        await fireEvent.keyDown(input, { key: "Escape" });

        // Name zone → rename only (no member input).
        clock += 10000;
        await dblClick(container.querySelector('[data-name-hit="node:n-product"]') as Element, 10, 10);
        await waitFor(() => expect(container.querySelector("#inline-rename")).not.toBeNull());
        expect(memberInput(container)).toBeNull();
        await fireEvent.keyDown(container.querySelector("#inline-rename") as Element, { key: "Escape" });

        // Divider line inside the node / node body → excluded.
        const divider = container.querySelector('.uml-diagram [data-node="n-product"] line') as Element;
        await dblClick(divider, 10, 10);
        expect(memberInput(container)).toBeNull();
        expect(container.querySelector("#inline-rename")).toBeNull();
        await dblClick(container.querySelector('.uml-diagram [data-node="n-product"] .uml-nd-box') as Element, 10, 10);
        expect(memberInput(container)).toBeNull();
        // Relation edge.
        await dblClick(container.querySelector('.uml-diagram [data-edge="e-order-pay"]') as Element, 10, 10);
        expect(memberInput(container)).toBeNull();

        // Blank inside a package (pkg-product: 386..603, 28..180; bottom strip below n-product is blank at (500, 172)?) —
        // use the package box below the product node: n-product bottom 164; (420, 172) is inside pkg-product and blank.
        const pkgRect = container.querySelector('.uml-pkg-frame[data-pkg="pkg-product"] .uml-pkg-box') as Element;
        clock += 10000;
        await dblClick(pkgRect, 420, 172);
        await waitFor(() => expect(queryByTestId(container, "create-menu")).not.toBeNull());
        expect(byTestId(container, "create-target").textContent?.trim()).toBe("在「商品」限界上下文内新建");
        expect(store.getState().file.model.classifiers).toHaveLength(6);
    });

    it("editing isolation: input double-clicks don't open the menu; Backspace / zoom shortcuts leave the model and zoom alone; first click outside commits & blocks select / drag; editing → blank double-click opens the create menu", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, 1029, 394);
        const svg = container.querySelector(".uml-diagram") as Element;
        const input = await openMember(container, "node:n-product|attributes");
        const before = JSON.stringify(store.getState().file.model);

        // Double-click inside the input: no create menu, editor stays.
        clock += 10000;
        await fireEvent.pointerDown(input, { button: 0, clientX: 5, clientY: 5 });
        clock += 100;
        await fireEvent.pointerDown(input, { button: 0, clientX: 5, clientY: 5 });
        clock += 10000;
        expect(queryByTestId(container, "create-menu")).toBeNull();
        expect(memberInput(container)).toBe(input);

        // Backspace / arrow keys / zoom shortcuts do not touch the model or the zoom.
        input.value = "abc";
        await fireEvent.keyDown(input, { key: "Backspace" });
        await fireEvent.keyDown(input, { key: "ArrowLeft" });
        await fireEvent.keyDown(input, { key: "=", ctrlKey: true });
        await fireEvent.keyDown(input, { key: "0", ctrlKey: true });
        expect(JSON.stringify(store.getState().file.model)).toBe(before);
        expect(byTestId(container, "zoom-pct").textContent).toBe("100%");
        expect(memberInput(container)).toBe(input);

        // First click outside (on another node): commits the current row (trimmed), closes, does NOT select / drag that node.
        input.value = " - outClick: int ";
        const other = container.querySelector('.uml-diagram [data-node="n-order"]') as Element;
        await fireEvent.pointerDown(other, { button: 0, clientX: 100, clientY: 220 });
        await fireEvent.pointerMove(window, { clientX: 160, clientY: 220 });
        await fireEvent.pointerUp(window, { clientX: 160, clientY: 220 });
        expect(memberInput(container)).toBeNull();
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-product")!.attributes.map((l) => l.text)).toContain("- outClick: int");
        expect(byTestId(container, "form-title").textContent).toBe("商品 Product");
        expect(other.getAttribute("transform")).toBe("translate(44,194)");
        expect(container.querySelector(".uml-node-chip")).toBeNull();

        // Fresh panel: editing → first blank click closes (empty → no write), second click within 450ms opens the create menu.
        const second = await mountPanel({ model: createSampleModel() });
        mockSvgRect(second.container.querySelector(".uml-diagram") as SVGSVGElement, 1029, 394);
        const svg2 = second.container.querySelector(".uml-diagram") as Element;
        const input2 = await openMember(second.container, "node:n-product|attributes");
        expect(memberInput(second.container)).toBe(input2);
        clock += 10000;
        await press(svg2, 500, 250);
        expect(memberInput(second.container)).toBeNull();
        expect(queryByTestId(second.container, "create-menu")).toBeNull();
        clock += 100;
        await press(svg2, 500, 250);
        await waitFor(() => expect(queryByTestId(second.container, "create-menu")).not.toBeNull());
        expect(byTestId(second.container, "create-target").textContent?.trim()).toBe("未归属（顶层）新建");
        expect(second.store.getState().file.model.classifiers.find((c) => c.id === "n-product")!.attributes).toHaveLength(3);
        void svg;
    });

    it("moving the inline input follows zoom (font size × zoom) and the row layout", async () => {
        const { container } = await mountPanel({ model: createSampleModel() });
        await fireEvent.click(container.querySelector("#uml-zoom-out") as HTMLElement);
        await fireEvent.click(container.querySelector("#uml-zoom-out") as HTMLElement);
        expect(byTestId(container, "zoom-pct").textContent).toBe("50%");
        const input = await openMember(container, "node:n-product|attributes");
        const wrap = memberWrap(container)!;
        // World (406, 146.5, 177, 19), font 11.5 × 0.5 = 5.75 → 5.8.
        expect([wrap.style.left, wrap.style.top, wrap.style.width, wrap.style.height]).toEqual(["203px", "73.3px", "88.5px", "9.5px"]);
        expect(input.style.fontSize).toBe("5.8px");
        await fireEvent.keyDown(input, { key: "Escape" });
    });

    it("English locale placeholders and aria labels match the quick-add copy", async () => {
        const { container } = await mountPanel({ model: createSampleModel(), lang: "en_US" });
        let input = await openMember(container, "node:n-product|attributes");
        expect(input.getAttribute("aria-label")).toBe("Add attribute");
        expect(input.getAttribute("placeholder")).toBe("- id: UUID");
        await fireEvent.keyDown(input, { key: "Escape" });

        input = await openMember(container, "node:n-product|methods");
        expect(input.getAttribute("aria-label")).toBe("Add method");
        expect(input.getAttribute("placeholder")).toBe("+ total(): Money");
        await fireEvent.keyDown(input, { key: "Escape" });

        input = await openMember(container, "node:n-channel|attributes");
        expect(input.getAttribute("placeholder")).toBe("- timeout: int");
        await fireEvent.keyDown(input, { key: "Escape" });

        input = await openMember(container, "node:n-channel|methods");
        expect(input.getAttribute("placeholder")).toBe("+ pay(amount: Money): Result");
        await fireEvent.keyDown(input, { key: "Escape" });
    });
});

describe("inline member cleanup before model actions", () => {
    it("reset layout while editing: the confirm dialog takes focus (blur commits the current row per AC-99), the editor closes and the layout overrides are cleared", async () => {
        const model = createSampleModel();
        model.layout = { classifiers: { "n-product": { x: 16, y: 34 } } };
        const { container, store } = await mountPanel({ model, debounceMs: 5 });
        const input = await openMember(container, "node:n-product|attributes");
        input.value = "- keptReset: int";
        await fireEvent.keyDown(input, { key: "Enter" });
        input.value = "- viaDialogBlur: int";
        // Trigger the reset-layout confirmation while the editor is open: the dialog focuses itself,
        // so the input blurs and commits the current row (blur with content rule).
        await fireEvent.click(container.querySelector("#uml-reset-layout") as HTMLElement);
        await fireEvent.click(byTestId(container, "confirm-ok"));
        expect(memberInput(container)).toBeNull();
        const state = store.getState().file.model;
        const attrs = state.classifiers.find((c) => c.id === "n-product")!.attributes.map((l) => l.text);
        expect(attrs).toContain("- keptReset: int");
        expect(attrs).toContain("- viaDialogBlur: int");
        expect(state.layout).toBeUndefined();
        expect(nodeBox(container, "n-product").h).toBe(138); // 30 + 5×18 + 18
        // The editor is closed; no placeholder row remains in the preview or the model.
        expect(attrs).toHaveLength(5);
        expect(byTestId(container, "toast").textContent).toBe("已重置为自动布局");
    });

    it("loading the sample closes an open inline editor and leaves the canvas usable (no stuck editing state)", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel(), debounceMs: 5 });
        const input = await openMember(container, "node:n-product|attributes");
        input.value = "- typedNotCommitted: int";
        await fireEvent.click(container.querySelector("#uml-btn-sample") as HTMLElement);
        expect(queryByTestId(container, "confirm-dialog")).not.toBeNull();
        await fireEvent.click(byTestId(container, "confirm-ok"));
        expect(memberInput(container)).toBeNull();
        expect(byTestId(container, "toast").textContent).toContain("已并入示例（新增 3 个限界上下文");
        // 0.13.0 §26.2: the confirm dialog takes focus → blur commits the typed row (blur-with-content
        // rule); the merge keeps existing classifiers untouched, so the committed row survives.
        const attrs = store.getState().file.model.classifiers.find((c) => c.id === "n-product")!.attributes.map((l) => l.text);
        expect(attrs).toContain("- typedNotCommitted: int");
        expect(attrs).toHaveLength(4);
        // The canvas is not stuck in editing mode: a fresh double-click opens a new editor.
        const reopened = await openMember(container, "node:n-product|attributes");
        expect(reopened.getAttribute("data-member-node")).toBe("n-product");
        await fireEvent.keyDown(reopened, { key: "Escape" });
    });
});
