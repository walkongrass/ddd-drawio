import { fireEvent, waitFor, within } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSampleModel } from "@/model/uml/sample";
import type { WorkspaceIndexFile } from "@/model/uml/storage";
import { createEmptyModel, type Model, type ModelFile } from "@/model/uml/types";
import { byTestId, fakePlugin, mountPanel, queryByTestId, wait, type FakePlugin } from "./helpers";

// ---- Workspace seeding helpers (0.2.0 storage: index.json + projects/<id>.json) ----

interface Seed {
    id: string;
    name: string;
    model?: Model;
    rev?: number;
    updatedAt?: string;
}

function namedModel(name: string, base: Model = createSampleModel()): Model {
    const model = structuredClone(base);
    model.name = name;
    return model;
}

function projectPath(id: string): string {
    return `projects/${id}.json`;
}

function seedFiles(projects: Seed[], activeId: string, indexRev = 1): Record<string, unknown> {
    const files: Record<string, unknown> = {
        "index.json": {
            schemaVersion: 4,
            rev: indexRev,
            activeProjectId: activeId,
            projects: projects.map((project) => ({ id: project.id, name: project.name, createdAt: "2026-12-16T08:00:00.000Z" }))
        } satisfies WorkspaceIndexFile
    };
    for (const project of projects) {
        const model = project.model ? structuredClone(project.model) : namedModel(project.name);
        model.name = project.name;
        files[projectPath(project.id)] = {
            schemaVersion: 4,
            rev: project.rev ?? 1,
            updatedAt: project.updatedAt ?? "2026-12-16T08:00:00.000Z",
            model
        } satisfies ModelFile;
    }
    return files;
}

function readIndex(plugin: FakePlugin): WorkspaceIndexFile {
    return plugin.files["index.json"] as WorkspaceIndexFile;
}

function readProject(plugin: FakePlugin, id: string): ModelFile {
    return plugin.files[projectPath(id)] as ModelFile;
}

/** Three-project workspace: 甲 / 乙 / 丙 (all with sample content unless overridden). */
function threeProjects(activeId = "prj-a"): Record<string, unknown> {
    return seedFiles(
        [
            { id: "prj-a", name: "甲" },
            { id: "prj-b", name: "乙" },
            { id: "prj-c", name: "丙" }
        ],
        activeId
    );
}

// ---- DOM helpers ----

function toggle(container: HTMLElement): HTMLButtonElement {
    return container.querySelector("#uml-btn-proj-menu") as HTMLButtonElement;
}

function nameInput(container: HTMLElement): HTMLInputElement {
    return container.querySelector("#uml-model-name") as HTMLInputElement;
}

function formNameInput(container: HTMLElement): HTMLInputElement {
    return container.querySelector('input[data-bind="model.name"]') as HTMLInputElement;
}

function toastText(container: HTMLElement): string {
    return byTestId(container, "toast").textContent ?? "";
}

function menu(container: HTMLElement): HTMLElement | null {
    return queryByTestId(container, "project-menu");
}

async function openMenu(container: HTMLElement): Promise<HTMLElement> {
    await fireEvent.click(toggle(container));
    const el = byTestId(container, "project-menu");
    expect(el.getAttribute("role")).toBe("listbox");
    return el;
}

function rows(container: HTMLElement): HTMLElement[] {
    return Array.from(container.querySelectorAll('[data-testid="project-row"]')) as HTMLElement[];
}

function rowNames(container: HTMLElement): string[] {
    return rows(container).map((row) => (row.querySelector(".uml-proj-row-name")?.textContent ?? "").trim());
}

function rowByName(container: HTMLElement, name: string): HTMLElement {
    const row = rows(container).find((candidate) => (candidate.querySelector(".uml-proj-row-name")?.textContent ?? "").trim() === name);
    if (!row) {
        throw new Error(`project row not found: ${name}`);
    }
    return row;
}

function rowAct(container: HTMLElement, name: string, act: "pick" | "rename" | "dup" | "del"): HTMLButtonElement {
    return rowByName(container, name).querySelector(`[data-proj-act="${act}"]`) as HTMLButtonElement;
}

function renameRowInput(container: HTMLElement): HTMLInputElement | null {
    return container.querySelector('[data-role="proj-rename"]') as HTMLInputElement | null;
}

// ---- Inline canvas editor helpers (mirror ModelPanelInlineRename / InlineMember tests) ----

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

describe("ProjectSwitcher — top bar and listbox (AC-63, AC-81)", () => {
    it("renders 工程 [name] ▾ and opens a listbox with ✓ / highlight, inline actions and ＋ 新建工程", async () => {
        const plugin = fakePlugin(
            seedFiles(
                [
                    { id: "prj-a", name: "甲" },
                    { id: "prj-b", name: "乙" },
                    { id: "prj-c", name: "" }
                ],
                "prj-a"
            )
        );
        const { container } = await mountPanel({ plugin });

        // Top bar: label 「工程」, input keeps #uml-model-name, ▾ toggle, placeholder 「未命名工程」.
        expect(container.querySelector(".uml-model-name-label")?.textContent).toBe("工程");
        expect(nameInput(container).value).toBe("甲");
        expect(nameInput(container).getAttribute("placeholder")).toBe("未命名工程");
        expect(nameInput(container).getAttribute("aria-label")).toBe("工程名称（也是导出文件名）");
        expect(toggle(container).getAttribute("aria-haspopup")).toBe("listbox");
        expect(toggle(container).getAttribute("aria-expanded")).toBe("false");
        expect(toggle(container).getAttribute("aria-label")).toBe("工程列表");
        expect(menu(container)).toBeNull();

        await openMenu(container);
        expect(toggle(container).getAttribute("aria-expanded")).toBe("true");
        expect(byTestId(container, "project-menu").getAttribute("aria-label")).toBe("工程列表");
        expect(rowNames(container)).toEqual(["甲", "乙", "未命名工程"]);
        expect(rows(container)).toHaveLength(3);

        // Current row: ✓ + highlighted + aria-selected.
        const first = rows(container)[0];
        expect(first.getAttribute("role")).toBe("option");
        expect(first.getAttribute("aria-selected")).toBe("true");
        expect(first.classList.contains("is-active")).toBe(true);
        expect(first.querySelector(".uml-proj-check")?.textContent).toBe("✓");
        expect(rows(container)[1].getAttribute("aria-selected")).toBe("false");
        expect(rows(container)[1].classList.contains("is-active")).toBe(false);
        expect(rows(container)[1].querySelector(".uml-proj-check")?.textContent).toBe("");
        // Empty name renders the placeholder in a lighter style.
        expect(rows(container)[2].querySelector(".uml-proj-row-name")?.classList.contains("is-empty")).toBe(true);

        // Row actions: pick title carries the project name; ✎ / ⧉ / ✕ with titles and aria labels.
        const pickB = rowAct(container, "乙", "pick");
        expect(pickB.getAttribute("title")).toBe("切换到工程「乙」");
        const renameB = rowAct(container, "乙", "rename");
        expect(renameB.getAttribute("title")).toBe("重命名");
        expect(renameB.getAttribute("aria-label")).toBe("重命名工程");
        expect(renameB.textContent).toBe("✎");
        const dupB = rowAct(container, "乙", "dup");
        expect(dupB.getAttribute("title")).toBe("复制工程");
        expect(dupB.textContent).toBe("⧉");
        const delB = rowAct(container, "乙", "del");
        expect(delB.getAttribute("title")).toBe("删除工程");
        expect(delB.getAttribute("aria-label")).toBe("删除工程");
        expect(delB.textContent).toBe("✕");
        expect(delB.disabled).toBe(false);
        // Placeholder row's pick title uses the display name.
        expect(rowAct(container, "未命名工程", "pick").getAttribute("title")).toBe("切换到工程「未命名工程」");

        // Bottom: ＋ 新建工程.
        const newBtn = byTestId(container, "project-new");
        expect(newBtn.textContent).toBe("＋ 新建工程");
        expect(newBtn.getAttribute("data-proj-act")).toBe("new");

        // Toggle again closes.
        await fireEvent.click(toggle(container));
        expect(menu(container)).toBeNull();
        expect(toggle(container).getAttribute("aria-expanded")).toBe("false");
    });

    it("disables delete for the last remaining project with the 至少保留一个工程 title", async () => {
        const { container } = await mountPanel({ model: createSampleModel() });
        await openMenu(container);
        expect(rows(container)).toHaveLength(1);
        const del = rowAct(container, "电商订单系统", "del");
        expect(del.disabled).toBe(true);
        expect(del.getAttribute("title")).toBe("至少保留一个工程");
        expect(del.getAttribute("aria-label")).toBe("删除工程");
        expect(rowAct(container, "电商订单系统", "pick").getAttribute("title")).toBe("切换到工程「电商订单系统」");
    });

    it("closes on outside mousedown and Escape; F2 / zoom shortcuts are suppressed while open", async () => {
        const plugin = fakePlugin(threeProjects("prj-a"));
        const { container, store } = await mountPanel({ plugin });

        await openMenu(container);
        await fireEvent.mouseDown(document.body);
        expect(menu(container)).toBeNull();

        // Clicks inside the switcher (e.g. the toggle) do not trigger outside-close on mousedown.
        await openMenu(container);
        await fireEvent.mouseDown(toggle(container));
        expect(menu(container)).not.toBeNull();

        // F2 with a selection does not open the canvas inline rename while the list is open.
        await fireEvent.click(container.querySelector('[data-sel="classifier:n-order"]') as HTMLElement);
        await fireEvent.keyDown(window, { key: "F2" });
        expect(container.querySelector("#inline-rename")).toBeNull();
        // Ctrl/⌘ + = zoom is ignored while the list is open.
        await fireEvent.keyDown(window, { key: "=", ctrlKey: true });
        await wait(10);
        expect(byTestId(container, "zoom-pct").textContent).toBe("100%");

        // Escape closes the list only.
        await fireEvent.keyDown(window, { key: "Escape" });
        expect(menu(container)).toBeNull();
        expect(toggle(container).getAttribute("aria-expanded")).toBe("false");
        expect(store.getState().activeProjectId).toBe("prj-a");
        expect(byTestId(container, "toast").textContent).toBe("");

        // After closing, F2 renames the selected classifier again (focus is not in a field).
        (document.activeElement as HTMLElement | null)?.blur?.();
        await fireEvent.keyDown(window, { key: "F2" });
        await waitFor(() => expect(container.querySelector("#inline-rename")).not.toBeNull());
    });

    it("clicking the active row only closes the list (no switch, no toast)", async () => {
        const plugin = fakePlugin(threeProjects("prj-a"));
        const { container } = await mountPanel({ plugin });
        await openMenu(container);
        await fireEvent.click(rowAct(container, "甲", "pick"));
        expect(menu(container)).toBeNull();
        await wait(20);
        expect(toastText(container)).toBe("");
    });
});

describe("ProjectSwitcher — create / copy / rename (AC-64)", () => {
    it("creates a new project: default name + numbering, blank model, appended and activated, name focused, toast", async () => {
        const plugin = fakePlugin(seedFiles([{ id: "prj-a", name: "甲" }, { id: "prj-b", name: "乙" }], "prj-a"));
        const { container, store } = await mountPanel({ plugin });

        await openMenu(container);
        await fireEvent.click(byTestId(container, "project-new"));
        await waitFor(() => expect(toastText(container)).toBe("已新建工程「未命名工程」"));
        expect(store.getState().projects.map((p) => p.name)).toEqual(["甲", "乙", "未命名工程"]);
        const state = store.getState();
        const createdId = state.activeProjectId;
        expect(createdId).not.toBe("prj-a");
        expect(state.projects[2].id).toBe(createdId);
        expect(menu(container)).toBeNull();

        // Blank model with the new name; the top bar input shows it, is focused and fully selected.
        expect(state.file.model).toEqual(createEmptyModel("未命名工程"));
        expect(nameInput(container).value).toBe("未命名工程");
        await waitFor(() => expect(document.activeElement).toBe(nameInput(container)));
        expect(nameInput(container).selectionStart).toBe(0);
        expect(nameInput(container).selectionEnd).toBe("未命名工程".length);
        expect(queryByTestId(container, "empty-state")).not.toBeNull();
        expect(byTestId(container, "tree-counts").textContent).toBe("0 限界上下文 · 0 类 · 0 接口");

        // Persisted: project file + index (appended last, active).
        const idx = readIndex(plugin);
        expect(idx.projects.map((p) => p.name)).toEqual(["甲", "乙", "未命名工程"]);
        expect(idx.activeProjectId).toBe(createdId);
        const file = readProject(plugin, createdId);
        expect(file.schemaVersion).toBe(4);
        expect(file.rev).toBe(1);
        expect(file.model).toEqual(createEmptyModel("未命名工程"));

        // A second create appends 「未命名工程 2」.
        await openMenu(container);
        await fireEvent.click(byTestId(container, "project-new"));
        await waitFor(() => expect(toastText(container)).toBe("已新建工程「未命名工程 2」"));
        expect(store.getState().projects.map((p) => p.name)).toEqual(["甲", "乙", "未命名工程", "未命名工程 2"]);

        // The new list shows the new row as active.
        await openMenu(container);
        expect(rowNames(container)).toEqual(["甲", "乙", "未命名工程", "未命名工程 2"]);
        expect(rows(container)[3].classList.contains("is-active")).toBe(true);
    });

    it("copies the active project with a deep-cloned model and manual layout, activates it and focuses the name", async () => {
        const sourceModel = namedModel("订单");
        // v0.5.0 §17.9: legal manual layout (gap ≥ 8px to every non-containing shape) so opening the
        // source project leaves it untouched and the copy is a pure deep clone of the manual layout.
        sourceModel.layout = {
            packages: { "pkg-order": { x: 900, y: 420, w: 320, h: 220 } },
            classifiers: { "n-order": { x: 16, y: 150, w: 300, h: 180 } }
        };
        const plugin = fakePlugin(
            seedFiles(
                [
                    { id: "prj-a", name: "订单", model: sourceModel },
                    { id: "prj-b", name: "乙", model: namedModel("乙", createEmptyModel()) }
                ],
                "prj-a"
            )
        );
        const { container, store } = await mountPanel({ plugin });

        await openMenu(container);
        await fireEvent.click(rowAct(container, "订单", "dup"));
        await waitFor(() => expect(toastText(container)).toBe("已复制为工程「订单 副本」"));
        expect(store.getState().projects.map((p) => p.name)).toEqual(["订单", "乙", "订单 副本"]);
        const state = store.getState();
        const copyId = state.activeProjectId;
        expect(copyId).not.toBe("prj-a");
        expect(menu(container)).toBeNull();
        expect(state.file.model.name).toBe("订单 副本");
        expect(state.file.model.layout).toEqual(sourceModel.layout);
        expect(state.file.model.classifiers).toEqual(sourceModel.classifiers);
        expect(nameInput(container).value).toBe("订单 副本");
        await waitFor(() => expect(document.activeElement).toBe(nameInput(container)));
        expect(nameInput(container).selectionStart).toBe(0);
        expect(nameInput(container).selectionEnd).toBe("订单 副本".length);

        // Disk: new file rev 1, index appended + active; the source file is untouched.
        expect(readProject(plugin, copyId).rev).toBe(1);
        expect(readProject(plugin, copyId).model.layout).toEqual(sourceModel.layout);
        expect(readProject(plugin, "prj-a").rev).toBe(1);
        expect(readProject(plugin, "prj-a").model.name).toBe("订单");
        expect(readIndex(plugin).activeProjectId).toBe(copyId);

        // Copying a non-active project uses its own content/name and switches to the copy.
        await openMenu(container);
        await fireEvent.click(rowAct(container, "乙", "dup"));
        await waitFor(() => expect(toastText(container)).toBe("已复制为工程「乙 副本」"));
        expect(store.getState().projects.map((p) => p.name)).toEqual(["订单", "乙", "订单 副本", "乙 副本"]);
        expect(store.getState().file.model).toEqual(createEmptyModel("乙 副本"));
        expect(nameInput(container).value).toBe("乙 副本");
    });

    it("renaming from the top-bar input updates the right panel live and the list once saved", async () => {
        const plugin = fakePlugin(seedFiles([{ id: "prj-a", name: "订单" }, { id: "prj-b", name: "乙" }], "prj-a"));
        const { container, store } = await mountPanel({ plugin, debounceMs: 5 });

        await fireEvent.input(nameInput(container), { target: { value: "新订单名" } });
        expect(store.getState().file.model.name).toBe("新订单名");
        expect(formNameInput(container).value).toBe("新订单名");
        await waitFor(() => expect(readIndex(plugin).projects[0].name).toBe("新订单名"));
        expect(readProject(plugin, "prj-a").model.name).toBe("新订单名");
        expect(store.getState().projects[0].name).toBe("新订单名");
        expect(store.getState().activeProjectId).toBe("prj-a");

        await openMenu(container);
        expect(rowNames(container)).toEqual(["新订单名", "乙"]);
        const del = rowAct(container, "新订单名", "del");
        expect(del.disabled).toBe(false);
        expect(rowAct(container, "新订单名", "pick").getAttribute("title")).toBe("切换到工程「新订单名」");
    });

    it("row inline rename: ✎ opens a focused, select-all input; Enter commits and syncs the top bar and form", async () => {
        const plugin = fakePlugin(seedFiles([{ id: "prj-a", name: "订单" }, { id: "prj-b", name: "乙" }], "prj-a"));
        const { container, store } = await mountPanel({ plugin, debounceMs: 5 });

        await openMenu(container);
        await fireEvent.click(rowAct(container, "乙", "rename"));
        const input = renameRowInput(container);
        expect(input).not.toBeNull();
        expect(input!.value).toBe("乙");
        expect(input!.getAttribute("maxlength")).toBe("60");
        expect(input!.getAttribute("placeholder")).toBe("未命名工程");
        expect(input!.getAttribute("aria-label")).toBe("工程名称");
        await waitFor(() => expect(document.activeElement).toBe(input));
        expect(input!.selectionStart).toBe(0);
        expect(input!.selectionEnd).toBe("乙".length);

        // Enter commits the rename of the non-active project without switching.
        input!.value = "乙改";
        await fireEvent.input(input!);
        await fireEvent.keyDown(input!, { key: "Enter" });
        expect(renameRowInput(container)).toBeNull();
        expect(menu(container)).not.toBeNull();
        await waitFor(() => expect(store.getState().projects.map((p) => p.name)).toEqual(["订单", "乙改"]));
        expect(rowNames(container)).toEqual(["订单", "乙改"]);
        expect(store.getState().activeProjectId).toBe("prj-a");
        expect(store.getState().file.model.name).toBe("订单");
        expect(readProject(plugin, "prj-b").model.name).toBe("乙改");
        expect(readProject(plugin, "prj-b").rev).toBe(2);
        await waitFor(() => expect(readIndex(plugin).projects[1].name).toBe("乙改"));

        // Renaming the active row syncs the top bar input, the right-panel form and the disk.
        await fireEvent.click(rowAct(container, "订单", "rename"));
        const activeInput = renameRowInput(container)!;
        activeInput.value = "改名后的订单";
        await fireEvent.input(activeInput);
        await fireEvent.keyDown(activeInput, { key: "Enter" });
        await waitFor(() => expect(nameInput(container).value).toBe("改名后的订单"));
        expect(formNameInput(container).value).toBe("改名后的订单");
        await waitFor(() => expect(readIndex(plugin).projects[0].name).toBe("改名后的订单"));
        expect(readProject(plugin, "prj-a").model.name).toBe("改名后的订单");
        expect(rowNames(container)).toEqual(["改名后的订单", "乙改"]);

        // Blur commits as well; an emptied name shows the placeholder.
        await fireEvent.click(rowAct(container, "乙改", "rename"));
        const blurInput = renameRowInput(container)!;
        blurInput.value = "";
        await fireEvent.input(blurInput);
        await fireEvent.blur(blurInput);
        await waitFor(() => expect(store.getState().projects.map((p) => p.name)).toEqual(["改名后的订单", ""]));
        expect(renameRowInput(container)).toBeNull();
        expect(rowNames(container)).toEqual(["改名后的订单", "未命名工程"]);
        expect(rowByName(container, "未命名工程").querySelector(".uml-proj-row-name")?.classList.contains("is-empty")).toBe(true);
        await waitFor(() => expect(readProject(plugin, "prj-b").model.name).toBe(""));
    });

    it("row inline rename: Esc cancels without closing the list or writing; IME Enter is ignored", async () => {
        const plugin = fakePlugin(seedFiles([{ id: "prj-a", name: "订单" }, { id: "prj-b", name: "乙" }], "prj-a"));
        const { container, store } = await mountPanel({ plugin, debounceMs: 5 });

        await openMenu(container);
        await fireEvent.click(rowAct(container, "乙", "rename"));
        const input = renameRowInput(container)!;
        input.value = "乱改的名字";
        await fireEvent.input(input);
        // IME composition Enter does not commit.
        await fireEvent.keyDown(input, { key: "Enter", isComposing: true });
        expect(renameRowInput(container)).not.toBeNull();
        expect(store.getState().projects[1].name).toBe("乙");
        // Escape cancels the rename only: the list stays open and nothing changed.
        await fireEvent.keyDown(input, { key: "Escape" });
        expect(renameRowInput(container)).toBeNull();
        expect(menu(container)).not.toBeNull();
        expect(rowNames(container)).toEqual(["订单", "乙"]);
        expect(store.getState().projects.map((p) => p.name)).toEqual(["订单", "乙"]);
        expect(readProject(plugin, "prj-b").model.name).toBe("乙");
        expect(plugin.files["index.json"]).toBeDefined();
        expect(readProject(plugin, "prj-b").rev).toBe(1);

        // Outside click while renaming closes the list and discards the draft.
        await fireEvent.click(rowAct(container, "乙", "rename"));
        const outsideInput = renameRowInput(container)!;
        outsideInput.value = "点外面不保存";
        await fireEvent.input(outsideInput);
        await fireEvent.mouseDown(document.body);
        expect(menu(container)).toBeNull();
        expect(renameRowInput(container)).toBeNull();
        expect(store.getState().projects.map((p) => p.name)).toEqual(["订单", "乙"]);
    });
});

describe("ProjectSwitcher — switching (AC-65)", () => {
    it("flushes the current project, loads the target and resets view state (selection, zoom, scroll), closes the list and toasts", async () => {
        const plugin = fakePlugin(
            seedFiles(
                [
                    { id: "prj-a", name: "甲" },
                    { id: "prj-b", name: "乙", model: namedModel("乙", createEmptyModel()) }
                ],
                "prj-a"
            )
        );
        // Pending debounce never fires on its own: the switch itself must flush 甲.
        const { container, store } = await mountPanel({ plugin, debounceMs: 10000 });

        // View state to be reset: a selected classifier, zoom 125%, scrolled canvas.
        await fireEvent.click(container.querySelector('[data-sel="classifier:n-order"]') as HTMLElement);
        expect(byTestId(container, "form-title").textContent).toBe("订单 Order");
        await fireEvent.click(container.querySelector("#uml-zoom-in") as HTMLElement);
        await waitFor(() => expect(byTestId(container, "zoom-pct").textContent).toBe("125%"));
        const scroller = container.querySelector(".uml-canvas-scroll") as HTMLElement;
        scroller.scrollLeft = 120;
        scroller.scrollTop = 80;

        // Pending unsaved edit on 甲.
        await fireEvent.input(nameInput(container), { target: { value: "甲改" } });
        expect(store.getState().dirty).toBe(true);

        await openMenu(container);
        await fireEvent.click(rowAct(container, "乙", "pick"));
        await waitFor(() => expect(toastText(container)).toBe("已切换到工程「乙」"));
        expect(store.getState().activeProjectId).toBe("prj-b");

        // 甲 was flushed before switching.
        expect(readProject(plugin, "prj-a").model.name).toBe("甲改");
        expect(readProject(plugin, "prj-a").rev).toBe(2);
        expect(readIndex(plugin).projects[0].name).toBe("甲改");
        expect(readIndex(plugin).activeProjectId).toBe("prj-b");

        // Target loaded: 乙 is empty, name in the top bar, menu closed, toast shown.
        expect(store.getState().file.model).toEqual(createEmptyModel("乙"));
        expect(nameInput(container).value).toBe("乙");
        expect(menu(container)).toBeNull();
        expect(queryByTestId(container, "empty-state")).not.toBeNull();
        expect(store.getState().dirty).toBe(false);

        // View state reset: selection cleared, zoom back to 100%, scroll back to top-left.
        expect(queryByTestId(container, "form-title")).toBeNull();
        expect(container.querySelector(".uml-fsec-title")?.textContent).toBe("工程信息");
        expect(byTestId(container, "zoom-pct").textContent).toBe("100%");
        expect(scroller.scrollLeft).toBe(0);
        expect(scroller.scrollTop).toBe(0);

        // Switching back loads 甲's flushed content (name 甲改) and its sample diagram.
        await openMenu(container);
        expect(rowNames(container)).toEqual(["甲改", "乙"]);
        await fireEvent.click(rowAct(container, "甲改", "pick"));
        await waitFor(() => expect(toastText(container)).toBe("已切换到工程「甲改」"));
        expect(store.getState().activeProjectId).toBe("prj-a");
        expect(nameInput(container).value).toBe("甲改");
        expect(byTestId(container, "tree-counts").textContent).toBe("3 限界上下文 · 5 类 · 1 接口");
        expect(container.querySelector(".uml-diagram")).not.toBeNull();
    });

    it("blocks the switch when flushing fails, keeps the 保存失败 + 重试 status, and switches after retry", async () => {
        const plugin = fakePlugin(
            seedFiles(
                [
                    { id: "prj-a", name: "甲" },
                    { id: "prj-b", name: "乙", model: namedModel("乙", createEmptyModel()) }
                ],
                "prj-a"
            )
        );
        const { container, store } = await mountPanel({ plugin, debounceMs: 10000 });
        await fireEvent.input(nameInput(container), { target: { value: "未保存" } });
        plugin.failSave = () => true;

        await openMenu(container);
        await fireEvent.click(rowAct(container, "乙", "pick"));
        await waitFor(() => expect(byTestId(container, "save-status").getAttribute("data-state")).toBe("error"));
        expect(byTestId(container, "save-status").textContent).toContain("保存失败");
        expect(byTestId(container, "save-retry")).toBeTruthy();
        expect(store.getState().activeProjectId).toBe("prj-a");
        expect(store.getState().file.model.name).toBe("未保存");
        expect(nameInput(container).value).toBe("未保存");
        expect(byTestId(container, "tree-counts").textContent).toBe("3 限界上下文 · 5 类 · 1 接口");
        expect(toastText(container)).toBe("");
        expect(menu(container)).toBeNull();

        // Disk recovers → 重试 saves 甲, then the same switch succeeds.
        plugin.failSave = false;
        await fireEvent.click(byTestId(container, "save-retry"));
        await waitFor(() => expect(byTestId(container, "save-status").getAttribute("data-state")).toBe("saved"));
        expect(readProject(plugin, "prj-a").model.name).toBe("未保存");
        await openMenu(container);
        await fireEvent.click(rowAct(container, "乙", "pick"));
        await waitFor(() => expect(toastText(container)).toBe("已切换到工程「乙」"));
        expect(store.getState().activeProjectId).toBe("prj-b");
        expect(nameInput(container).value).toBe("乙");
        expect(store.getState().error).toBe("");
        expect(queryByTestId(container, "save-retry")).toBeNull();
    });

    it("disables the switcher while switching (switching state) and re-enables it afterwards", async () => {
        const plugin = fakePlugin(
            seedFiles(
                [
                    { id: "prj-a", name: "甲" },
                    { id: "prj-b", name: "乙", model: namedModel("乙", createEmptyModel()) }
                ],
                "prj-a"
            )
        );
        const { container, store } = await mountPanel({ plugin, debounceMs: 10000 });
        await fireEvent.input(nameInput(container), { target: { value: "待保存" } });

        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        plugin.saveImpl = async (name: string, content: unknown) => {
            if (name === "projects/prj-a.json") {
                await gate;
            }
            plugin.files[name] = structuredClone(content);
            return { code: 0, msg: "", data: null };
        };

        await openMenu(container);
        await fireEvent.click(rowAct(container, "乙", "pick"));
        try {
            await waitFor(() => expect(store.getState().switching).toBe(true));
            expect(toggle(container).disabled).toBe(true);
            expect(nameInput(container).disabled).toBe(true);
            expect(store.getState().activeProjectId).toBe("prj-a");
        } finally {
            release();
        }
        await waitFor(() => expect(store.getState().activeProjectId).toBe("prj-b"));
        expect(store.getState().switching).toBe(false);
        expect(toggle(container).disabled).toBe(false);
        expect(nameInput(container).disabled).toBe(false);
    });

    it("shows the warning notice for a target whose project file is missing or corrupt, localized in English", async () => {
        const files = seedFiles([{ id: "prj-a", name: "甲" }], "prj-a");
        (files["index.json"] as WorkspaceIndexFile).projects.push(
            { id: "prj-b", name: "乙", createdAt: "2026-12-16T08:00:00.000Z" },
            { id: "prj-c", name: "丙", createdAt: "2026-12-16T08:00:00.000Z" }
        );
        files[projectPath("prj-c")] = "{corrupt";
        const plugin = fakePlugin(files);
        const { container } = await mountPanel({ plugin, lang: "en_US" });

        await openMenu(container);
        await fireEvent.click(rowAct(container, "乙", "pick"));
        await waitFor(() => expect(byTestId(container, "notice-bar").textContent).toContain("Project file is missing; reset to an empty project"));
        expect(nameInput(container).value).toBe("乙");

        await openMenu(container);
        await fireEvent.click(rowAct(container, "丙", "pick"));
        await waitFor(() => expect(byTestId(container, "notice-bar").textContent).toContain("Project file is not valid JSON; reset to an empty project"));
        expect(nameInput(container).value).toBe("丙");
    });
});

describe("ProjectSwitcher — delete (AC-66)", () => {
    it("asks for confirmation (exact copy), cancel keeps everything, confirm deletes the active project and activates the next", async () => {
        const plugin = fakePlugin(
            seedFiles(
                [
                    { id: "prj-a", name: "甲" },
                    { id: "prj-b", name: "乙" },
                    { id: "prj-c", name: "丙", model: namedModel("丙", createEmptyModel()) }
                ],
                "prj-b"
            )
        );
        const { container, store } = await mountPanel({ plugin });

        await openMenu(container);
        await fireEvent.click(rowAct(container, "乙", "del"));
        expect(menu(container)).toBeNull();
        const dialog = byTestId(container, "confirm-dialog");
        expect(dialog.querySelector("h4")?.textContent).toBe("删除工程");
        expect(within(dialog).getByTestId("confirm-line").textContent).toBe(
            "删除工程「乙」？该工程的限界上下文、类、接口、关系与手动布局将一并删除，无法恢复。"
        );
        const cancelBtn = byTestId(container, "confirm-cancel");
        expect(cancelBtn.textContent?.trim()).toBe("取消");
        expect(byTestId(container, "confirm-ok").textContent?.trim()).toBe("删除工程");
        // Safe choice focused first: Enter does not delete by accident.
        expect(document.activeElement).toBe(cancelBtn);

        // Cancel: nothing removed.
        await fireEvent.click(cancelBtn);
        expect(queryByTestId(container, "confirm-dialog")).toBeNull();
        expect(store.getState().projects.map((p) => p.id)).toEqual(["prj-a", "prj-b", "prj-c"]);
        expect(store.getState().activeProjectId).toBe("prj-b");
        expect(plugin.files[projectPath("prj-b")]).toBeDefined();
        expect(toastText(container)).toBe("");

        // Confirm: the active project is deleted → next project (丙) is activated.
        await openMenu(container);
        await fireEvent.click(rowAct(container, "乙", "del"));
        await fireEvent.click(byTestId(container, "confirm-ok"));
        await waitFor(() => expect(toastText(container)).toBe("已删除工程「乙」"));
        expect(store.getState().projects.map((p) => p.name)).toEqual(["甲", "丙"]);
        expect(store.getState().activeProjectId).toBe("prj-c");
        expect(nameInput(container).value).toBe("丙");
        expect(queryByTestId(container, "empty-state")).not.toBeNull();
        expect(plugin.files[projectPath("prj-b")]).toBeUndefined();
        const idx = readIndex(plugin);
        expect(idx.projects.map((p) => p.id)).toEqual(["prj-a", "prj-c"]);
        expect(idx.activeProjectId).toBe("prj-c");

        // The list now has two rows again; deleting the last remaining project is disabled.
        await openMenu(container);
        expect(rowNames(container)).toEqual(["甲", "丙"]);
    });

    it("deleting the active last project activates the previous one; a single remaining project cannot be deleted", async () => {
        const plugin = fakePlugin(
            seedFiles(
                [
                    { id: "prj-a", name: "甲" },
                    { id: "prj-b", name: "乙" }
                ],
                "prj-b"
            )
        );
        const { container, store } = await mountPanel({ plugin });

        await openMenu(container);
        await fireEvent.click(rowAct(container, "乙", "del"));
        await fireEvent.click(byTestId(container, "confirm-ok"));
        await waitFor(() => expect(toastText(container)).toBe("已删除工程「乙」"));
        expect(store.getState().projects.map((p) => p.id)).toEqual(["prj-a"]);
        expect(store.getState().activeProjectId).toBe("prj-a");
        expect(nameInput(container).value).toBe("甲");
        expect(plugin.files[projectPath("prj-b")]).toBeUndefined();
        expect(readIndex(plugin).activeProjectId).toBe("prj-a");

        await openMenu(container);
        expect(rows(container)).toHaveLength(1);
        const del = rowAct(container, "甲", "del");
        expect(del.disabled).toBe(true);
        expect(del.getAttribute("title")).toBe("至少保留一个工程");
        // Clicking the disabled button does nothing.
        await fireEvent.click(del);
        expect(queryByTestId(container, "confirm-dialog")).toBeNull();
        expect(store.getState().projects.map((p) => p.id)).toEqual(["prj-a"]);
    });

    it("deleting a non-active project keeps the current project and its content; placeholders name unnamed projects", async () => {
        const plugin = fakePlugin(
            seedFiles(
                [
                    { id: "prj-a", name: "甲" },
                    { id: "prj-b", name: "" },
                    { id: "prj-c", name: "丙" }
                ],
                "prj-a"
            )
        );
        const { container, store } = await mountPanel({ plugin });

        await openMenu(container);
        await fireEvent.click(rowAct(container, "未命名工程", "del"));
        const dialog = byTestId(container, "confirm-dialog");
        expect(within(dialog).getByTestId("confirm-line").textContent).toBe(
            "删除工程「未命名工程」？该工程的限界上下文、类、接口、关系与手动布局将一并删除，无法恢复。"
        );
        await fireEvent.click(byTestId(container, "confirm-ok"));
        await waitFor(() => expect(toastText(container)).toBe("已删除工程「未命名工程」"));
        expect(store.getState().projects.map((p) => p.id)).toEqual(["prj-a", "prj-c"]);
        expect(store.getState().activeProjectId).toBe("prj-a");
        expect(nameInput(container).value).toBe("甲");
        expect(byTestId(container, "tree-counts").textContent).toBe("3 限界上下文 · 5 类 · 1 接口");
        expect(plugin.files[projectPath("prj-b")]).toBeUndefined();
        expect(readIndex(plugin).projects.map((p) => p.id)).toEqual(["prj-a", "prj-c"]);
        expect(readIndex(plugin).activeProjectId).toBe("prj-a");
        expect(readProject(plugin, "prj-c").rev).toBe(1);
    });
});

describe("ProjectSwitcher — migration / backup notices and project scope (AC-67, AC-68)", () => {
    it("shows the one-time migration notice after loading a legacy model.json (zh), dismissible", async () => {
        const legacyModel = namedModel("订单工程");
        const legacyRaw = { schemaVersion: 3, rev: 5, updatedAt: "2026-12-16T08:00:00.000Z", model: legacyModel };
        const plugin = fakePlugin({ "model.json": structuredClone(legacyRaw) });
        const { container, store } = await mountPanel({ plugin });

        const notice = byTestId(container, "notice-bar");
        expect(notice.textContent).toContain("已将原有模型迁移为工程「订单工程」");
        expect(nameInput(container).value).toBe("订单工程");
        expect(store.getState().projects.map((p) => p.name)).toEqual(["订单工程"]);
        // Legacy file kept as read-only backup; project file + index written.
        expect(plugin.files["model.json"]).toEqual(legacyRaw);
        expect(readProject(plugin, "prj-legacy").model.name).toBe("订单工程");
        expect(readProject(plugin, "prj-legacy").rev).toBe(5);
        expect(readIndex(plugin).activeProjectId).toBe("prj-legacy");

        await fireEvent.click(notice.querySelector(".uml-x-btn") as HTMLElement);
        expect(queryByTestId(container, "notice-bar")).toBeNull();
    });

    it("localizes the migration notice in English, including the placeholder for an empty legacy name", async () => {
        const withName = fakePlugin({
            "model.json": { schemaVersion: 3, rev: 2, updatedAt: "2026-12-16T08:00:00.000Z", model: namedModel("Order System") }
        });
        const named = await mountPanel({ plugin: withName, lang: "en_US" });
        expect(byTestId(named.container, "notice-bar").textContent).toContain('Existing model migrated to project "Order System"');
        expect(nameInput(named.container).value).toBe("Order System");

        const unnamed = fakePlugin({
            "model.json": { schemaVersion: 3, rev: 1, updatedAt: "", model: namedModel("") }
        });
        const empty = await mountPanel({ plugin: unnamed, lang: "en_US" });
        expect(byTestId(empty.container, "notice-bar").textContent).toContain('Existing model migrated to project "Untitled project"');
        expect(nameInput(empty.container).value).toBe("");
        expect(nameInput(empty.container).getAttribute("placeholder")).toBe("Untitled project");
    });

    it("shows the index-restored-from-backup warning in zh and en", async () => {
        const backup: WorkspaceIndexFile = {
            schemaVersion: 4,
            rev: 3,
            activeProjectId: "prj-a",
            projects: [{ id: "prj-a", name: "甲", createdAt: "2026-12-16T08:00:00.000Z" }]
        };
        const buildFiles = (): Record<string, unknown> => ({
            "index.json": "{corrupt",
            "index.bak.json": structuredClone(backup),
            [projectPath("prj-a")]: {
                schemaVersion: 4,
                rev: 5,
                updatedAt: "2026-12-16T08:00:00.000Z",
                model: namedModel("甲")
            }
        });

        const zh = await mountPanel({ plugin: fakePlugin(buildFiles()) });
        expect(byTestId(zh.container, "notice-bar").textContent).toContain("工程索引已从备份恢复");
        expect(nameInput(zh.container).value).toBe("甲");

        const en = await mountPanel({ plugin: fakePlugin(buildFiles()), lang: "en_US" });
        expect(byTestId(en.container, "notice-bar").textContent).toContain("Project index restored from backup");
        expect(nameInput(en.container).value).toBe("甲");
    });

    it("load sample / clear model only affect the active project and keep its name", async () => {
        const plugin = fakePlugin(seedFiles([{ id: "prj-a", name: "订单" }, { id: "prj-b", name: "乙" }], "prj-a"));
        const { container, store } = await mountPanel({ plugin });

        await fireEvent.click(container.querySelector('[data-act="clear-model"]') as HTMLElement);
        await fireEvent.click(byTestId(container, "confirm-ok"));
        expect(toastText(container)).toBe("已清空模型");
        expect(queryByTestId(container, "empty-state")).not.toBeNull();
        // Content replaced, project name kept; the other project is untouched.
        expect(store.getState().file.model.name).toBe("订单");
        expect(nameInput(container).value).toBe("订单");
        await waitFor(() => expect(readProject(plugin, "prj-a").model.packages).toHaveLength(0));
        expect(readProject(plugin, "prj-a").model.name).toBe("订单");
        expect(readProject(plugin, "prj-b").rev).toBe(1);
        expect(readProject(plugin, "prj-b").model.classifiers).toHaveLength(6);
        expect(readIndex(plugin).projects.map((p) => p.name)).toEqual(["订单", "乙"]);

        // Switching to 乙 shows its untouched content.
        await openMenu(container);
        await fireEvent.click(rowAct(container, "乙", "pick"));
        await waitFor(() => expect(store.getState().activeProjectId).toBe("prj-b"));
        expect(byTestId(container, "tree-counts").textContent).toBe("3 限界上下文 · 5 类 · 1 接口");
    });

    it("discards uncommitted inline edits before switching, while rows committed with Enter are kept", async () => {
        const plugin = fakePlugin(
            seedFiles(
                [
                    { id: "prj-a", name: "甲" },
                    { id: "prj-b", name: "乙", model: namedModel("乙", createEmptyModel()) }
                ],
                "prj-a"
            )
        );
        const { container, store } = await mountPanel({ plugin, debounceMs: 5 });

        // Open the canvas inline member editor and commit one row with Enter.
        await dblClick(container.querySelector('[data-member-hit="node:n-product|attributes"]') as Element);
        const memberInput = await waitFor(() => {
            const el = container.querySelector("#inline-member") as HTMLInputElement | null;
            expect(el).not.toBeNull();
            return el as HTMLInputElement;
        });
        memberInput.value = "- extra: int";
        await fireEvent.input(memberInput);
        await fireEvent.keyDown(memberInput, { key: "Enter" });
        expect(container.querySelector("#inline-member")).not.toBeNull();

        // Also open an inline rename on a class name with an uncommitted draft.
        // (A member editor is open, so close it via the project menu's switch instead.)
        await openMenu(container);
        await fireEvent.click(rowAct(container, "乙", "pick"));
        await waitFor(() => expect(store.getState().activeProjectId).toBe("prj-b"));
        expect(container.querySelector("#inline-member")).toBeNull();
        // The Enter-committed row was kept and flushed with 甲 before switching.
        await waitFor(() =>
            expect(readProject(plugin, "prj-a").model.classifiers.find((c) => c.id === "n-product")!.attributes).toHaveLength(4)
        );
        expect(
            readProject(plugin, "prj-a").model.classifiers
                .find((c) => c.id === "n-product")!
                .attributes.some((line) => line.text.includes("extra: int"))
        ).toBe(true);

        // Inline rename draft: double-click a class name, type a draft, then switch → draft discarded.
        await openMenu(container);
        await fireEvent.click(rowAct(container, "甲", "pick"));
        await waitFor(() => expect(store.getState().activeProjectId).toBe("prj-a"));
        await dblClick(container.querySelector('[data-name-hit="node:n-order"]') as Element);
        const renameInput = await waitFor(() => {
            const el = container.querySelector("#inline-rename") as HTMLInputElement | null;
            expect(el).not.toBeNull();
            return el as HTMLInputElement;
        });
        renameInput.value = "不该保存的名字";
        await fireEvent.input(renameInput);
        await openMenu(container);
        await fireEvent.click(rowAct(container, "乙", "pick"));
        await waitFor(() => expect(store.getState().activeProjectId).toBe("prj-b"));
        expect(container.querySelector("#inline-rename")).toBeNull();
        await wait(30);
        // 甲's file still carries the original name (draft was discarded, not committed).
        expect(readProject(plugin, "prj-a").model.classifiers.find((c) => c.id === "n-order")!.name).toBe("订单 Order");
    });
});

describe("ProjectSwitcher — English UI and help (AC-81)", () => {
    it("renders the project labels in English (top bar, right-panel project info, export gate)", async () => {
        const { container } = await mountPanel({ lang: "en_US" });
        expect(container.querySelector(".uml-model-name-label")?.textContent).toBe("Project");
        expect(nameInput(container).getAttribute("placeholder")).toBe("Untitled project");
        expect(nameInput(container).getAttribute("aria-label")).toBe("Project name (also the export file name)");
        expect(toggle(container).getAttribute("aria-label")).toBe("Project list");
        expect(container.querySelector(".uml-fsec-title")?.textContent).toBe("Project information");
        expect(container.querySelector(".uml-flabel")?.textContent).toBe("Project name (also the export file name)");
        expect(formNameInput(container).getAttribute("placeholder")).toBe("Untitled project");
        expect(byTestId(container, "model-name-error").textContent).toBe("Project name cannot be empty");

        // Export gate uses the localized project-name message.
        await fireEvent.click(container.querySelector("#uml-btn-export") as HTMLElement);
        expect(toastText(container)).toBe("Cannot export: Project name cannot be empty");
    });

    it("covers every English project menu label, toast and confirm copy", async () => {
        const plugin = fakePlugin(
            seedFiles(
                [
                    { id: "prj-a", name: "Alpha" },
                    { id: "prj-b", name: "Beta" },
                    { id: "prj-c", name: "" }
                ],
                "prj-a"
            )
        );
        const { container, store } = await mountPanel({ plugin, lang: "en_US" });

        await openMenu(container);
        expect(rowNames(container)).toEqual(["Alpha", "Beta", "Untitled project"]);
        expect(rowAct(container, "Beta", "pick").getAttribute("title")).toBe("Switch to project “Beta”");
        expect(rowAct(container, "Beta", "rename").getAttribute("title")).toBe("Rename");
        expect(rowAct(container, "Beta", "rename").getAttribute("aria-label")).toBe("Rename project");
        expect(rowAct(container, "Beta", "dup").getAttribute("title")).toBe("Copy project");
        expect(rowAct(container, "Beta", "del").getAttribute("title")).toBe("Delete project");
        expect(rowAct(container, "Beta", "del").getAttribute("aria-label")).toBe("Delete project");
        expect(byTestId(container, "project-new").textContent).toBe("+ New project");

        // Row rename input: English placeholder + aria label.
        await fireEvent.click(rowAct(container, "Beta", "rename"));
        expect(renameRowInput(container)?.getAttribute("placeholder")).toBe("Untitled project");
        expect(renameRowInput(container)?.getAttribute("aria-label")).toBe("Project name");
        await fireEvent.keyDown(renameRowInput(container)!, { key: "Escape" });

        // New project toast.
        await fireEvent.click(byTestId(container, "project-new"));
        await waitFor(() => expect(toastText(container)).toBe("Created project “Untitled”"));
        expect(store.getState().projects.map((p) => p.name)).toEqual(["Alpha", "Beta", "", "Untitled"]);

        // Copy toast.
        await openMenu(container);
        await fireEvent.click(rowAct(container, "Beta", "dup"));
        await waitFor(() => expect(toastText(container)).toBe("Copied to project “Beta Copy”"));
        expect(store.getState().projects.map((p) => p.name)).toEqual(["Alpha", "Beta", "", "Untitled", "Beta Copy"]);

        // Delete confirm copy + toast (deleting the non-active Beta).
        await openMenu(container);
        await fireEvent.click(rowAct(container, "Beta", "del"));
        const dialog = byTestId(container, "confirm-dialog");
        expect(dialog.querySelector("h4")?.textContent).toBe("Delete project");
        expect(within(dialog).getByTestId("confirm-line").textContent).toBe(
            "Delete project “Beta”? Its bounded contexts, classes, interfaces, relations and manual layout will be deleted and cannot be recovered."
        );
        expect(byTestId(container, "confirm-cancel").textContent?.trim()).toBe("Cancel");
        expect(byTestId(container, "confirm-ok").textContent?.trim()).toBe("Delete project");
        await fireEvent.click(byTestId(container, "confirm-ok"));
        await waitFor(() => expect(toastText(container)).toBe("Deleted project “Beta”"));

        // Switch toast.
        await openMenu(container);
        await fireEvent.click(rowAct(container, "Alpha", "pick"));
        await waitFor(() => expect(toastText(container)).toBe("Switched to project “Alpha”"));
        expect(store.getState().activeProjectId).toBe("prj-a");
    });

    it("lists the multi-project and 0.2.0 compatibility notes in the help dialog (zh and en)", async () => {
        const zh = await mountPanel();
        await fireEvent.click(zh.container.querySelector("#uml-btn-help") as HTMLElement);
        const zhHelp = byTestId(zh.container, "help-dialog");
        expect(zhHelp.textContent).toContain("v0.2.0 多工程与兼容说明");
        expect(zhHelp.textContent).toContain("多工程：顶栏「工程 [名称 ▾]」");
        expect(zhHelp.textContent).toContain("有向关联与关联类仅 0.2.0+ 识别");
        expect(zhHelp.textContent).toContain("忽略关联类虚线、有向关联退化为普通关联");
        expect(zhHelp.textContent).toContain("旧版单模型 model.json 自动迁移为第一个工程");
        await fireEvent.keyDown(window, { key: "Escape" });

        const en = await mountPanel({ lang: "en_US" });
        await fireEvent.click(en.container.querySelector("#uml-btn-help") as HTMLElement);
        const enHelp = byTestId(en.container, "help-dialog");
        expect(enHelp.textContent).toContain("v0.2.0 projects & compatibility");
        expect(enHelp.textContent).toContain("Multiple projects: the top bar shows Project [name ▾]");
        expect(enHelp.textContent).toContain("directed associations and association classes are only recognised by 0.2.0+");
        expect(enHelp.textContent).toContain("degrades directed associations to plain associations");
    });
});
