import { fireEvent, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildClassDiagramXml } from "@/model/drawio/classDiagram";
import { validateClassXml } from "@/model/drawio/classValidateXml";
import { nodeMetrics } from "@/model/drawio/classLayout";
import { umlLabels } from "@/model/drawio/umlLabels";
import { createSampleModel } from "@/model/uml/sample";
import type { Model } from "@/model/uml/types";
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

async function dblClick(target: Element, clientX = 0, clientY = 0, options: { gap?: number; dx?: number } = {}): Promise<void> {
    clock += 10000;
    await press(target, clientX, clientY);
    clock += options.gap ?? 120;
    await press(target, clientX + (options.dx ?? 0), clientY);
    clock += 10000;
}

function nameHit(container: HTMLElement, key: string): Element {
    const el = container.querySelector(`[data-name-hit="${key}"]`);
    if (!el) {
        throw new Error(`name hit ${key} not found`);
    }
    return el;
}

function renameInput(container: HTMLElement): HTMLInputElement | null {
    return container.querySelector("#inline-rename");
}

function renameWrap(container: HTMLElement): HTMLElement | null {
    return container.querySelector("#inline-rename-wrap") as HTMLElement | null;
}

async function openRenameByDblClick(container: HTMLElement, key: string): Promise<HTMLInputElement> {
    await dblClick(nameHit(container, key), 10, 10);
    await waitFor(() => expect(renameInput(container)).not.toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(renameInput(container)));
    return renameInput(container) as HTMLInputElement;
}

async function setValue(input: HTMLInputElement, value: string): Promise<void> {
    input.value = value;
    await fireEvent.input(input);
}

function validatedXml(model: Model): string {
    const xml = buildClassDiagramXml(model, { lang: "zh", modified: "2026-12-16T08:30:00.000Z" }).xml;
    expect(validateClassXml(xml)).toEqual([]);
    return xml;
}

describe("inline rename heat zones and overlay (v0.2.0 §10.9 / AC-84, AC-88)", () => {
    it("renders transparent name-hit zones over class / interface headers and bounded context tabs, below the ＋ handle", async () => {
        const { container } = await mountPanel({ model: createSampleModel() });
        // Class n-product: box 185×102, header 30 → rect x 1.5, y 1.5, w 182, h 30.
        const cls = nameHit(container, "node:n-product");
        expect([cls.getAttribute("x"), cls.getAttribute("y"), cls.getAttribute("width"), cls.getAttribute("height")]).toEqual(["1.5", "1.5", "182", "30"]);
        expect(cls.getAttribute("fill")).toBe("transparent");
        expect(cls.getAttribute("pointer-events")).toBe("all");
        // Interface n-channel: box 340×94, header 44 → same rect pattern covering «interface» + name.
        const iface = nameHit(container, "node:n-channel");
        expect([iface.getAttribute("x"), iface.getAttribute("y"), iface.getAttribute("width"), iface.getAttribute("height")]).toEqual(["1.5", "1.5", "337", "44"]);
        // Package pkg-product: tab x 386, y 28, tabW 109, tab height 24 → rect x+1, y+1, max(8, tabW−2)=107, height 23.
        const pkg = nameHit(container, "pkg:pkg-product");
        expect([pkg.getAttribute("x"), pkg.getAttribute("y"), pkg.getAttribute("width"), pkg.getAttribute("height")]).toEqual(["387", "29", "107", "23"]);
        // The ＋ handle is painted after the name zone inside the node → still receives clicks.
        const node = container.querySelector('.uml-diagram [data-node="n-product"]') as Element;
        const hit = node.querySelector('[data-name-hit="node:n-product"]') as Element;
        const dot = node.querySelector(".uml-lnk-dot") as Element;
        expect(hit.compareDocumentPosition(dot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it("double-clicking the class name zone opens #inline-rename over the title band with focus + select-all", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        // Single click on the name zone still selects the node (ordinary pointerdown semantics).
        await press(nameHit(container, "node:n-product"), 10, 10);
        expect(byTestId(container, "form-title").textContent).toBe("商品 Product");
        expect(renameInput(container)).toBeNull();

        const input = await openRenameByDblClick(container, "node:n-product");
        // n-product box (402, 62, 185×102), header 30: width max(185−8,150)=177; left 402+92.5−88.5=406; top 62+(30−20)/2=67.
        const wrap = renameWrap(container)!;
        expect(wrap.style.left).toBe("406px");
        expect(wrap.style.top).toBe("67px");
        expect(wrap.style.width).toBe("177px");
        expect(wrap.style.height).toBe("20px");
        expect(wrap.classList.contains("type-class")).toBe(true);
        expect(input.style.fontSize).toBe("13.5px");
        expect(input.value).toBe("商品 Product");
        expect(input.getAttribute("data-rename-type")).toBe("node");
        expect(input.getAttribute("data-rename-id")).toBe("n-product");
        expect(input.getAttribute("aria-label")).toBe("重命名类");
        expect(input.getAttribute("maxlength")).toBe("40");
        expect(input.getAttribute("aria-invalid")).toBe("false");
        expect(input.getAttribute("aria-describedby")).toBe("inline-rename-err");
        expect(document.activeElement).toBe(input);
        expect(input.selectionStart).toBe(0);
        expect(input.selectionEnd).toBe("商品 Product".length);
        // No create menu opened; the input lives in the preview stage layer, outside the SVG.
        expect(queryByTestId(container, "create-menu")).toBeNull();
        expect(input.closest(".uml-diagram")).toBeNull();
        expect(input.closest(".uml-canvas-stage")).not.toBeNull();
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-product")!.name).toBe("商品 Product");
    });

    it("interface header and bounded context tab open the overlay at their own geometry / aria labels", async () => {
        const { container } = await mountPanel({ model: createSampleModel() });

        // Interface n-channel: box (645, 62, 340×94), header 44 → width 332, left 645+170−166=649, top 62+22.5=84.5.
        let input = await openRenameByDblClick(container, "node:n-channel");
        let wrap = renameWrap(container)!;
        expect(wrap.classList.contains("type-interface")).toBe(true);
        expect([wrap.style.left, wrap.style.top, wrap.style.width, wrap.style.height]).toEqual(["649px", "84.5px", "332px", "20px"]);
        expect(input.style.fontSize).toBe("13.5px");
        expect(input.getAttribute("aria-label")).toBe("重命名接口");
        expect(input.value).toBe("支付渠道 PaymentChannel");
        // The «interface» line stays visible in the SVG header behind the overlay.
        expect(Array.from(container.querySelectorAll('.uml-diagram [data-node="n-channel"] text')).some((el) => (el.textContent ?? "").includes("«interface»"))).toBe(true);
        await fireEvent.keyDown(input, { key: "Escape" });
        expect(renameInput(container)).toBeNull();

        // Package pkg-product tab: x 386, y 28, tabW 109 → width max(109−6, 124)=124; left 386+54.5−62=378.5; top 30.
        input = await openRenameByDblClick(container, "pkg:pkg-product");
        wrap = renameWrap(container)!;
        expect(wrap.classList.contains("type-pkg")).toBe(true);
        expect([wrap.style.left, wrap.style.top, wrap.style.width, wrap.style.height]).toEqual(["378.5px", "30px", "124px", "20px"]);
        expect(input.style.fontSize).toBe("11.5px");
        expect(input.getAttribute("data-rename-type")).toBe("pkg");
        expect(input.getAttribute("data-rename-id")).toBe("pkg-product");
        expect(input.getAttribute("aria-label")).toBe("重命名限界上下文");
        expect(input.value).toBe("商品");
        await fireEvent.keyDown(input, { key: "Escape" });
        expect(renameInput(container)).toBeNull();
    });

    it("the ＋ handle still wins over the name zone: double-clicking it never opens rename or the create menu", async () => {
        const { container } = await mountPanel({ model: createSampleModel() });
        const dot = container.querySelector('.uml-diagram [data-node="n-product"] .uml-lnk-dot') as Element;
        await dblClick(dot, 10, 10);
        expect(renameInput(container)).toBeNull();
        expect(queryByTestId(container, "create-menu")).toBeNull();
    });

    it("scales the overlay geometry and font with zoom (50%)", async () => {
        const { container } = await mountPanel({ model: createSampleModel() });
        await fireEvent.click(container.querySelector("#uml-zoom-out") as HTMLElement);
        await fireEvent.click(container.querySelector("#uml-zoom-out") as HTMLElement);
        expect(byTestId(container, "zoom-pct").textContent).toBe("50%");
        const input = await openRenameByDblClick(container, "node:n-product");
        const wrap = renameWrap(container)!;
        // World (406, 67, 177, 20) × 0.5; font 13.5 × 0.5 = 6.75 → rounded to 6.8.
        expect([wrap.style.left, wrap.style.top, wrap.style.width, wrap.style.height]).toEqual(["203px", "33.5px", "88.5px", "10px"]);
        expect(input.style.fontSize).toBe("6.8px");
    });
});

describe("inline rename commit / cancel / validation (AC-85–AC-87)", () => {
    it("Enter commits trim() to the model, syncs tree / form / preview / export, keeps id / bounded contextId / relations / layout", async () => {
        const model = createSampleModel();
        // v0.5.0 §17.9: a legal manual layout (far right/bottom of the auto row, gap ≥ 8px) so opening
        // the project keeps it untouched; the long rename only widens the package in place.
        model.layout = { packages: { "pkg-product": { x: 900, y: 420 } } };
        const { container, store, plugin } = await mountPanel({ model, debounceMs: 5 });
        const before = structuredClone(model);
        const input = await openRenameByDblClick(container, "node:n-product");

        const nextName = "商品 Product 扩展名称很长很长很长很长";
        await setValue(input, `  ${nextName}  `);
        await fireEvent.keyDown(input, { key: "Enter" });
        expect(renameInput(container)).toBeNull();
        expect(byTestId(container, "toast").textContent).toBe("");

        const state = store.getState().file.model;
        const node = state.classifiers.find((c) => c.id === "n-product")!;
        expect(node.name).toBe(nextName);
        expect(node.id).toBe("n-product");
        expect(node.packageId).toBe("pkg-product");
        expect(state.classifiers.map((c) => c.id)).toEqual(before.classifiers.map((c) => c.id));
        expect(state.classifiers.map((c) => c.packageId)).toEqual(before.classifiers.map((c) => c.packageId));
        expect(state.relations).toEqual(before.relations);
        expect(state.packages).toEqual(before.packages);
        // Manual layout override untouched (and still legal after the long rename → no avoidance).
        expect(state.layout).toEqual({ packages: { "pkg-product": { x: 900, y: 420 } } });
        expect(byTestId(container, "toast").textContent).toBe("");

        // Tree row + form title + form name input + preview text + box width follow the natural size.
        await waitFor(() => expect(container.querySelector('[data-sel="classifier:n-product"] .uml-t-name')?.textContent).toBe(nextName));
        expect(byTestId(container, "form-title").textContent).toBe(nextName);
        expect((container.querySelector('.uml-finput[data-bind="node.name"]') as HTMLInputElement).value).toBe(nextName);
        await waitFor(() => expect(Array.from(container.querySelectorAll('.uml-diagram [data-node="n-product"] text')).map((el) => (el.textContent ?? "").trim())).toContain(nextName));
        const expectedW = nodeMetrics(node, umlLabels("zh")).w;
        expect(expectedW).toBeGreaterThan(185);
        expect(container.querySelector('.uml-diagram [data-node="n-product"] .uml-nd-box')?.getAttribute("width")).toBe(String(expectedW));

        // Export uses the new name and stays valid.
        const xml = validatedXml(state);
        expect(xml).toContain(`value="${nextName}"`);
        expect(xml).not.toContain('value="商品 Product"');

        // Persisted through the store (debounced save) and selection stays on the renamed node.
        await waitFor(() => expect((plugin.files["projects/prj-legacy.json"] as { model: Model }).model.classifiers.find((c) => c.id === "n-product")!.name).toBe(nextName));
        expect(plugin.saveCalls).toBe(1);
    });

    it("submitting the same name (incl. trim-equal) closes without writing the model or triggering a save", async () => {
        const { container, store, plugin } = await mountPanel({ model: createSampleModel(), debounceMs: 5 });
        const before = JSON.stringify(store.getState().file.model);

        // Enter with the untouched value.
        let input = await openRenameByDblClick(container, "node:n-product");
        await fireEvent.keyDown(input, { key: "Enter" });
        expect(renameInput(container)).toBeNull();
        expect(JSON.stringify(store.getState().file.model)).toBe(before);

        // Only surrounding whitespace differs → trim-equal → no write / no save.
        input = await openRenameByDblClick(container, "node:n-product");
        await setValue(input, "   商品 Product   ");
        await fireEvent.keyDown(input, { key: "Enter" });
        expect(renameInput(container)).toBeNull();
        expect(JSON.stringify(store.getState().file.model)).toBe(before);
        await wait(30);
        expect(plugin.saveCalls).toBe(0);
        const stored = plugin.files["projects/prj-legacy.json"] as { rev: number; model: Model };
        expect(stored.rev).toBe(1);
        expect(stored.model.classifiers.find((c) => c.id === "n-product")!.name).toBe("商品 Product");
    });

    it("Esc cancels: original name restored, nothing written, no save", async () => {
        const { container, store, plugin } = await mountPanel({ model: createSampleModel(), debounceMs: 5 });
        const before = JSON.stringify(store.getState().file.model);
        const input = await openRenameByDblClick(container, "node:n-product");
        await setValue(input, "改了一半的名字");
        await fireEvent.keyDown(input, { key: "Escape" });
        expect(renameInput(container)).toBeNull();
        expect(JSON.stringify(store.getState().file.model)).toBe(before);
        await wait(30);
        expect(plugin.saveCalls).toBe(0);
        expect(byTestId(container, "form-title").textContent).toBe("商品 Product");
    });

    it("Enter on an empty / whitespace value keeps editing: red invalid state, shake, role=alert bubble, aria; typing a non-empty value clears it", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        const before = JSON.stringify(store.getState().file.model);
        const input = await openRenameByDblClick(container, "node:n-product");
        const wrap = renameWrap(container)!;
        const err = container.querySelector("#inline-rename-err") as HTMLElement;
        expect(err.getAttribute("role")).toBe("alert");
        expect(err.textContent).toBe("名称不能为空");
        expect(err.hidden).toBe(true);
        expect(wrap.classList.contains("is-invalid")).toBe(false);

        await setValue(input, "   ");
        await fireEvent.keyDown(input, { key: "Enter" });
        // Still editing, focused, invalid.
        expect(renameInput(container)).toBe(input);
        expect(document.activeElement).toBe(input);
        expect(wrap.classList.contains("is-invalid")).toBe(true);
        expect(wrap.classList.contains("shake")).toBe(true);
        expect(err.hidden).toBe(false);
        expect(input.getAttribute("aria-invalid")).toBe("true");
        expect(input.getAttribute("aria-describedby")).toBe("inline-rename-err");
        expect(JSON.stringify(store.getState().file.model)).toBe(before);

        // Non-empty input clears the error state.
        await setValue(input, "新商品");
        expect(wrap.classList.contains("is-invalid")).toBe(false);
        expect(err.hidden).toBe(true);
        expect(input.getAttribute("aria-invalid")).toBe("false");

        await fireEvent.keyDown(input, { key: "Enter" });
        expect(renameInput(container)).toBeNull();
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-product")!.name).toBe("新商品");
    });

    it("blur on an empty value cancels + toast「名称不能为空」; blur with text commits", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        // Empty blur → cancel + toast.
        let input = await openRenameByDblClick(container, "node:n-product");
        await setValue(input, "   ");
        await fireEvent.blur(input);
        expect(renameInput(container)).toBeNull();
        expect(byTestId(container, "toast").textContent).toBe("名称不能为空");
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-product")!.name).toBe("商品 Product");

        // Text blur → commit (trimmed).
        input = await openRenameByDblClick(container, "node:n-product");
        await setValue(input, "  失焦提交  ");
        await fireEvent.blur(input);
        expect(renameInput(container)).toBeNull();
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-product")!.name).toBe("失焦提交");
    });

    it("caps the committed name at 40 code points (maxlength=40 on the input)", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        const input = await openRenameByDblClick(container, "node:n-product");
        const long = "名".repeat(45);
        // Programmatic value bypasses maxlength; the commit path truncates as a fallback.
        input.value = long;
        await fireEvent.keyDown(input, { key: "Enter" });
        const name = store.getState().file.model.classifiers.find((c) => c.id === "n-product")!.name;
        expect(Array.from(name)).toHaveLength(40);
        expect(name).toBe("名".repeat(40));
    });

    it("IME composition: Enter / Esc during composition neither commit nor cancel (isComposing / keyCode 229)", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        const input = await openRenameByDblClick(container, "node:n-product");
        await setValue(input, "拼音改名");
        await fireEvent.keyDown(input, { key: "Enter", isComposing: true });
        expect(renameInput(container)).toBe(input);
        await fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
        expect(renameInput(container)).toBe(input);
        await fireEvent.keyDown(input, { key: "Escape", isComposing: true });
        expect(renameInput(container)).toBe(input);
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-product")!.name).toBe("商品 Product");

        // After composition ends, Enter commits.
        await fireEvent.keyDown(input, { key: "Enter" });
        expect(renameInput(container)).toBeNull();
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-product")!.name).toBe("拼音改名");
    });

    it("renaming a bounded context updates tab / tree / form; children and relations are untouched", async () => {
        const model = createSampleModel();
        // v0.5.0 §17.9: legal manual layout so opening the project keeps it untouched.
        model.layout = { packages: { "pkg-product": { x: 900, y: 420, w: 240 } } };
        const { container, store } = await mountPanel({ model });
        const childrenBefore = model.classifiers.filter((c) => c.packageId === "pkg-product");
        const input = await openRenameByDblClick(container, "pkg:pkg-product");
        await setValue(input, "商品目录");
        await fireEvent.keyDown(input, { key: "Enter" });
        expect(renameInput(container)).toBeNull();
        const state = store.getState().file.model;
        expect(state.packages.find((p) => p.id === "pkg-product")!.name).toBe("商品目录");
        expect(state.packages.map((p) => [p.id, p.parentId])).toEqual(model.packages.map((p) => [p.id, p.parentId]));
        expect(state.classifiers.map((c) => [c.id, c.packageId])).toEqual(model.classifiers.map((c) => [c.id, c.packageId]));
        expect(state.classifiers.filter((c) => c.packageId === "pkg-product").map((c) => c.id)).toEqual(childrenBefore.map((c) => c.id));
        expect(state.relations).toEqual(model.relations);
        expect(state.layout).toEqual({ packages: { "pkg-product": { x: 900, y: 420, w: 240 } } });
        await waitFor(() => expect(container.querySelector('[data-sel="package:pkg-product"] .uml-t-name')?.textContent).toBe("商品目录"));
        expect(byTestId(container, "form-title").textContent).toBe("商品目录");
        expect((container.querySelector('.uml-finput[data-bind="pkg.name"]') as HTMLInputElement).value).toBe("商品目录");
        const tabText = Array.from(container.querySelectorAll('.uml-diagram [data-pkg="pkg-product"] .uml-pkg-tab-text')).map((el) => (el.textContent ?? "").trim());
        expect(tabText).toEqual(["«package» 商品目录"]);
        const xml = validatedXml(state);
        expect(xml).toContain("«package» 商品目录");
        expect(xml).toContain('value="商品 Product"');
    });
});

describe("inline rename triggers: F2, isolation, double-click interop (AC-84, AC-86, AC-91)", () => {
    it("F2 with a selected class / bounded context opens rename; unselected F2 and F2 inside a form input do nothing; F2 while editing selects all", async () => {
        const { container } = await mountPanel({ model: createSampleModel() });

        // No selection → nothing.
        await fireEvent.keyDown(window, { key: "F2" });
        expect(renameInput(container)).toBeNull();

        // Selected class in the tree → F2 opens rename.
        await fireEvent.click(container.querySelector('[data-sel="classifier:n-product"]') as HTMLElement);
        await fireEvent.keyDown(window, { key: "F2" });
        await waitFor(() => expect(renameInput(container)).not.toBeNull());
        let input = renameInput(container)!;
        expect(input.getAttribute("data-rename-type")).toBe("node");
        expect(input.getAttribute("data-rename-id")).toBe("n-product");
        expect(document.activeElement).toBe(input);

        // F2 again inside the inline input selects all text.
        input.setSelectionRange(1, 1);
        await fireEvent.keyDown(input, { key: "F2" });
        expect(input.selectionStart).toBe(0);
        expect(input.selectionEnd).toBe(input.value.length);
        await fireEvent.keyDown(input, { key: "Escape" });

        // Focus inside the right-panel name input → F2 does nothing.
        const formInput = container.querySelector('.uml-finput[data-bind="node.name"]') as HTMLInputElement;
        formInput.focus();
        await fireEvent.keyDown(formInput, { key: "F2" });
        expect(renameInput(container)).toBeNull();

        // Selected package → F2 opens rename for the package.
        await fireEvent.click(container.querySelector('[data-sel="package:pkg-product"]') as HTMLElement);
        await fireEvent.keyDown(window, { key: "F2" });
        await waitFor(() => expect(renameInput(container)).not.toBeNull());
        input = renameInput(container)!;
        expect(input.getAttribute("data-rename-type")).toBe("pkg");
        expect(input.getAttribute("data-rename-id")).toBe("pkg-product");
        expect(input.value).toBe("商品");
        await fireEvent.keyDown(input, { key: "Escape" });
    });

    it("editing isolation: clicks / double-clicks inside the input never open the create menu; zoom shortcuts are ignored; the first click outside commits and blocks select / drag", async () => {
        const model = createSampleModel();
        const { container, store } = await mountPanel({ model });
        const layout = { width: 1029, height: 394 };
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const input = await openRenameByDblClick(container, "node:n-product");

        // Double-click inside the input → no create menu, editor stays open, native text handling left alone.
        clock += 10000;
        await fireEvent.pointerDown(input, { button: 0, clientX: 5, clientY: 5 });
        clock += 100;
        await fireEvent.pointerDown(input, { button: 0, clientX: 5, clientY: 5 });
        clock += 10000;
        expect(queryByTestId(container, "create-menu")).toBeNull();
        expect(renameInput(container)).toBe(input);

        // Zoom shortcuts are ignored while editing.
        await fireEvent.keyDown(input, { key: "=", ctrlKey: true });
        await fireEvent.keyDown(input, { key: "0", ctrlKey: true });
        expect(byTestId(container, "zoom-pct").textContent).toBe("100%");
        expect(renameInput(container)).toBe(input);

        // First click outside the input on another node: commits the rename, does NOT select / drag that node.
        await setValue(input, "外点提交");
        const other = container.querySelector('.uml-diagram [data-node="n-order"]') as Element;
        await fireEvent.pointerDown(other, { button: 0, clientX: 100, clientY: 220 });
        await fireEvent.pointerMove(window, { clientX: 160, clientY: 220 });
        await fireEvent.pointerUp(window, { clientX: 160, clientY: 220 });
        expect(renameInput(container)).toBeNull();
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-product")!.name).toBe("外点提交");
        // n-order was neither selected nor moved.
        expect(byTestId(container, "form-title").textContent).toBe("外点提交");
        expect(container.querySelector('.uml-diagram [data-node="n-order"]')?.getAttribute("transform")).toBe("translate(44,194)");
        expect(container.querySelector(".uml-node-chip")).toBeNull();
    });

    it("editing → first blank click closes the editor and counts as the first click: a second click within 450ms opens the create menu", async () => {
        const model = createSampleModel();
        const { container } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, 1029, 394);
        const svg = container.querySelector(".uml-diagram") as Element;
        const input = await openRenameByDblClick(container, "node:n-product");

        // Changing nothing, then click blank at (500, 250): commits/closes the editor (no write), records click 1.
        clock += 10000;
        await press(svg, 500, 250);
        expect(renameInput(container)).toBeNull();
        expect(queryByTestId(container, "create-menu")).toBeNull();
        // Second click within 450ms at the same spot opens the create menu (top-level target).
        clock += 100;
        await press(svg, 500, 250);
        await waitFor(() => expect(queryByTestId(container, "create-menu")).not.toBeNull());
        expect(byTestId(container, "create-target").textContent?.trim()).toBe("未归属（顶层）新建");
    });

    it("double-clicking a node body / divider or a relation does not open rename or a member row; drag from the name zone still moves the node", async () => {
        const model = createSampleModel();
        const { container, store } = await mountPanel({ model });
        const before = JSON.stringify(store.getState().file.model);

        // Node body (below the sections hit? box border area) → excluded, no editor.
        const boxEl = container.querySelector('.uml-diagram [data-node="n-product"] .uml-nd-box') as Element;
        await dblClick(boxEl, 10, 10);
        expect(renameInput(container)).toBeNull();
        expect(container.querySelector("#inline-member")).toBeNull();
        expect(queryByTestId(container, "create-menu")).toBeNull();
        // Relation edge.
        await dblClick(container.querySelector('.uml-diagram [data-edge="e-order-pay"]') as Element, 10, 10);
        expect(renameInput(container)).toBeNull();

        // Dragging from the name zone (title band) still drags the node as before; the second click of that
        // drag is not a double-click because the pointer moved ≥ 6px.
        const hit = nameHit(container, "node:n-product");
        clock += 10000;
        await fireEvent.pointerDown(hit, { button: 0, clientX: 430, clientY: 70 });
        await fireEvent.pointerMove(window, { clientX: 450, clientY: 80 });
        expect(container.querySelector('.uml-diagram [data-node="n-product"]')?.getAttribute("transform")).toBe("translate(422,72)");
        await fireEvent.pointerCancel(window);
        expect(container.querySelector('.uml-diagram [data-node="n-product"]')?.getAttribute("transform")).toBe("translate(402,62)");
        await fireEvent.pointerUp(window, { clientX: 450, clientY: 80 });
        expect(renameInput(container)).toBeNull();
        expect(JSON.stringify(store.getState().file.model)).toBe(before);
        // Tolerance: a moved press is not a double-click.
        const hit2 = nameHit(container, "node:n-product");
        clock += 10000;
        await fireEvent.pointerDown(hit2, { button: 0, clientX: 430, clientY: 70 });
        await fireEvent.pointerUp(window, { clientX: 430, clientY: 70 });
        clock += 100;
        await fireEvent.pointerDown(hit2, { button: 0, clientX: 438, clientY: 70 });
        await fireEvent.pointerUp(window, { clientX: 438, clientY: 70 });
        expect(renameInput(container)).toBeNull();
    });

    it("English locale: aria labels, error bubble and blur toast", async () => {
        const { container } = await mountPanel({ model: createSampleModel(), lang: "en_US" });
        let input = await openRenameByDblClick(container, "node:n-product");
        expect(input.getAttribute("aria-label")).toBe("Rename class");
        expect(container.querySelector("#inline-rename-err")?.textContent).toBe("Name cannot be empty");
        await setValue(input, "");
        await fireEvent.keyDown(input, { key: "Enter" });
        expect(renameWrap(container)!.classList.contains("is-invalid")).toBe(true);
        await fireEvent.blur(input);
        expect(renameInput(container)).toBeNull();
        expect(byTestId(container, "toast").textContent).toBe("Name cannot be empty");

        input = await openRenameByDblClick(container, "node:n-channel");
        expect(input.getAttribute("aria-label")).toBe("Rename interface");
        await fireEvent.keyDown(input, { key: "Escape" });

        input = await openRenameByDblClick(container, "pkg:pkg-product");
        expect(input.getAttribute("aria-label")).toBe("Rename bounded context");
        await fireEvent.keyDown(input, { key: "Escape" });
    });

    it("canvas hint and help dialog document inline rename and inline member rows (AC-91, AC-103)", async () => {
        const { container } = await mountPanel({ model: createSampleModel() });
        expect(container.querySelector(".uml-cap-hint")?.textContent).toContain("双击类 / 接口名称或上下文标签改名（选中后 F2）");
        expect(container.querySelector(".uml-cap-hint")?.textContent).toContain("双击属性 / 方法分区加一行");
        await fireEvent.click(container.querySelector("#uml-btn-help") as HTMLElement);
        const text = byTestId(container, "help-dialog").textContent ?? "";
        expect(text).toContain("画布内联改名");
        expect(text).toContain("双击类 / 接口名称区");
        expect(text).toContain("选中后按 F2");
        expect(text).toContain("名称不能为空");
        expect(text).toContain("画布上直接加属性 / 方法");
        expect(text).toContain("双击类 / 接口框的属性分区或方法分区");
        expect(text).toContain("连续录入");
    });

    it("renders the English inline rename / member help copy", async () => {
        const { container } = await mountPanel({ model: createSampleModel(), lang: "en_US" });
        expect(container.querySelector(".uml-cap-hint")?.textContent).toContain("double-click a class / interface name or bounded context tab to rename (F2 when selected)");
        await fireEvent.click(container.querySelector("#uml-btn-help") as HTMLElement);
        const text = byTestId(container, "help-dialog").textContent ?? "";
        expect(text).toContain("Inline rename on the canvas");
        expect(text).toContain("press F2 with the element selected");
        expect(text).toContain("Add attributes / methods directly on the canvas");
        expect(text).toContain("continuous entry");
    });
});

describe("inline rename cleanup when the model changes", () => {
    it("clearing / loading replaces the model and closes the rename editor; deleting the edited node closes it too", async () => {
        // Deleting the edited node via the form closes the inline editor (defensive effect).
        const first = await mountPanel({ model: createSampleModel(), debounceMs: 5 });
        const input = await openRenameByDblClick(first.container, "node:n-product");
        await setValue(input, "未提交的名字");
        await fireEvent.click(first.container.querySelector('[data-act="del-node"]') as HTMLElement);
        expect(queryByTestId(first.container, "confirm-dialog")).not.toBeNull();
        await fireEvent.click(byTestId(first.container, "confirm-ok"));
        expect(renameInput(first.container)).toBeNull();
        expect(first.store.getState().file.model.classifiers.some((c) => c.id === "n-product")).toBe(false);
        expect(first.store.getState().file.model.classifiers.find((c) => c.id === "n-order")!.name).toBe("订单 Order");

        // Loading the sample while renaming: the confirm dialog takes focus → blur commits the typed
        // name (blur-with-content rule); 0.13.0 merge keeps existing bounded contexts untouched.
        const second = await mountPanel({ model: createSampleModel(), debounceMs: 5 });
        const input2 = await openRenameByDblClick(second.container, "pkg:pkg-product");
        await setValue(input2, "半截限界上下文名");
        await fireEvent.click(second.container.querySelector("#uml-btn-sample") as HTMLElement);
        await fireEvent.click(byTestId(second.container, "confirm-ok"));
        expect(renameInput(second.container)).toBeNull();
        expect(second.store.getState().file.model.packages.find((p) => p.id === "pkg-product")!.name).toBe("半截限界上下文名");
        // AC-474: the renamed 商品 frees its old name, so the merged sample package takes 「商品」 (no suffix).
        expect(second.store.getState().file.model.packages.map((p) => p.name)).toEqual(["订单", "半截限界上下文名", "支付", "订单 2", "商品", "支付 2"]);
        // Canvas usable afterwards: F2 on a selected node opens a fresh editor.
        await fireEvent.click(second.container.querySelector('[data-sel="classifier:n-order"]') as HTMLElement);
        await fireEvent.keyDown(window, { key: "F2" });
        await waitFor(() => expect(renameInput(second.container)).not.toBeNull());
        expect(renameInput(second.container)!.getAttribute("data-rename-id")).toBe("n-order");
    });
});
