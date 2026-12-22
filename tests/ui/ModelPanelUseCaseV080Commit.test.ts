import { fireEvent, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useCaseLayoutConflicts } from "@/model/drawio/useCaseAvoidance";
import { computeUseCaseLayout, ucBoundaryNaturalSize } from "@/model/drawio/useCaseLayout";
import { createSampleProjectModel, createUseCaseSample } from "@/model/uml/sample";
import { createEmptyModel, type Model } from "@/model/uml/types";
import { byTestId, enMessages, mountPanel, zhMessages } from "./helpers";

// ---- v1.12 §21.3.4–§21.3.5 / §21.6 / §21.7 / §21.9–§21.10 (0.8.0 D3, #110):
// commit layer for boundary drag / resize (pins + override + member translation + avoidance in ONE
// store.update), reset layout, delete boundary, help v0.8.0 copy and the WeChat reward funding ----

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

async function mountUc(model: Model, lang: "zh_CN" | "en_US" = "zh_CN") {
    const mounted = await mountPanel({ model, lang, debounceMs: 5 });
    await fireEvent.click(byTestId(mounted.container, "view-tab-usecase"));
    await waitFor(() => expect(mounted.container.querySelector(".uml-uc-diagram")).not.toBeNull());
    const svg = mounted.container.querySelector(".uml-uc-diagram") as SVGSVGElement;
    const uc = mounted.store.getState().file.model.useCase ?? { actors: [], boundaries: [], useCases: [], relations: [] };
    const layout = computeUseCaseLayout(uc);
    mockSvgRect(svg, layout.width, layout.height);
    return { ...mounted, svg, layout };
}

function bndRect(container: HTMLElement, id: string): { x: number; y: number; w: number; h: number } {
    const rect = container.querySelector(`.uml-uc-diagram [data-uc-boundary="${id}"] .uml-uc-bnd-box`)!;
    return {
        x: Number(rect.getAttribute("x")),
        y: Number(rect.getAttribute("y")),
        w: Number(rect.getAttribute("width")),
        h: Number(rect.getAttribute("height"))
    };
}

/** World top-left of a use case box, derived from the rendered ellipse centre (rx = w/2, ry = h/2). */
function ucBoxOf(container: HTMLElement, id: string): { x: number; y: number; w: number; h: number } {
    const el = container.querySelector(`.uml-uc-diagram [data-uc-usecase="${id}"] .uml-uc-usecase-shape`)!;
    const cx = Number(el.getAttribute("cx"));
    const cy = Number(el.getAttribute("cy"));
    const rx = Number(el.getAttribute("rx"));
    const ry = Number(el.getAttribute("ry"));
    return { x: cx - rx, y: cy - ry, w: rx * 2, h: ry * 2 };
}

function toastOf(container: HTMLElement): string {
    return byTestId(container, "toast").textContent ?? "";
}

function boundaryEl(container: HTMLElement, id: string): Element {
    const el = container.querySelector(`.uml-uc-diagram [data-uc-boundary="${id}"]`);
    if (!el) {
        throw new Error(`missing boundary ${id}`);
    }
    return el;
}

/** Press-and-release on the boundary (below the 5px threshold): selects it, shows the 8 handles, no commit. */
async function selectBoundary(container: HTMLElement, id: string, clientX: number, clientY: number): Promise<void> {
    clock += 10000;
    await fireEvent.pointerDown(boundaryEl(container, id), { button: 0, clientX, clientY });
    await fireEvent.pointerUp(window, { clientX, clientY });
    await waitFor(() => expect(container.querySelector(`[data-uc-bnd-handles="${id}"]`)).not.toBeNull());
}

/** Manual boundary 420×420 at (420,60) (natural 376×430) + a manual member uc-manage at (660,420). */
function overridesModel(): Model {
    const uc = createUseCaseSample();
    uc.layout = {
        boundaries: { "sb-shop": { x: 420, y: 60, w: 420, h: 480 } },
        useCases: { "uc-manage": { x: 660, y: 420 } }
    };
    const model = createEmptyModel("手动边界");
    model.useCase = uc;
    return model;
}

/** Auto boundaries 边界一 (28,28,220,124) and 边界二 (292,28,220,124) with one member each; no actors. */
function twoBoundaryModel(): Model {
    const model = createEmptyModel("双边界");
    model.useCase = {
        actors: [],
        boundaries: [
            { id: "b1", name: "边界一" },
            { id: "b2", name: "边界二" }
        ],
        useCases: [
            { id: "u1", name: "甲", boundaryId: "b1" },
            { id: "u2", name: "乙", boundaryId: "b2" }
        ],
        relations: []
    };
    return model;
}

/** 边界一 with a manually placed member u1 at its auto grid spot (52,82); 边界二 auto at (292,28). */
function twoBoundaryYieldModel(): Model {
    const model = twoBoundaryModel();
    model.useCase!.layout = { useCases: { u1: { x: 52, y: 82 } } };
    return model;
}

/** Actor 角色甲 (28,28,46,64), 边界一 (178,28,220,124) with member 甲, unassigned 丙 at (178,192,112,46). */
function pushShapesModel(): Model {
    const model = createEmptyModel("推挤");
    model.useCase = {
        actors: [{ id: "a1", name: "角色甲" }],
        boundaries: [{ id: "b1", name: "边界一" }],
        useCases: [
            { id: "u1", name: "甲", boundaryId: "b1" },
            { id: "u3", name: "丙", boundaryId: null }
        ],
        relations: []
    };
    return model;
}

/** Sample + an auto boundary 报表系统, an auto unassigned use case 通知用户 and one manual actor. */
function pinnedModel(): Model {
    const uc = createUseCaseSample();
    uc.boundaries.push({ id: "sb-extra", name: "报表系统" });
    uc.useCases.push({ id: "uc-report", name: "导出报表", boundaryId: "sb-extra" });
    uc.useCases.push({ id: "uc-notify", name: "通知用户", boundaryId: null });
    uc.layout = { actors: { "ac-admin": { x: 40, y: 300 } } };
    const model = createEmptyModel("钉住");
    model.useCase = uc;
    return model;
}

// ---------------------------------------------------------------------------
// Boundary move commit (AC-297 / AC-298)
// ---------------------------------------------------------------------------

describe("boundary move commit — pins + override in ONE store.update (v1.12 §21.3.4, AC-297 / AC-298)", () => {
    it("pins every other automatic shape (boundary / actors / unassigned use case) at its drag-start position; manual shapes stay; one update, rev +1", async () => {
        const { container, store, plugin } = await mountUc(pinnedModel());
        const before = structuredClone(store.getState().file.model);
        expect(bndRect(container, "sb-shop")).toEqual({ x: 193, y: 28, w: 300, h: 340 });
        expect(bndRect(container, "sb-extra")).toEqual({ x: 537, y: 28, w: 220, h: 124 });
        expect(ucBoxOf(container, "uc-notify")).toEqual({ x: 193, y: 408, w: 112, h: 46 });
        const revBefore = store.getState().file.rev;
        const updateSpy = vi.spyOn(store, "update");

        clock += 10000;
        await fireEvent.pointerDown(boundaryEl(container, "sb-shop"), { button: 0, clientX: 300, clientY: 42 });
        await fireEvent.pointerMove(window, { clientX: 330, clientY: 62 }); // +30, +20 → raw (223, 48)
        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 223, y: 48, w: 300, h: 340 }));
        // dragging only updates the live preview: no store write until release
        expect(updateSpy).not.toHaveBeenCalled();
        expect(store.getState().file.model).toEqual(before);
        await fireEvent.pointerUp(window, { clientX: 330, clientY: 62 });

        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 223, y: 48, w: 300, h: 340 }));
        const after = store.getState().file.model.useCase!;
        expect(after.layout).toEqual({
            actors: {
                "ac-admin": { x: 40, y: 300 }, // already manual → untouched
                "ac-customer": { x: 28, y: 28 },
                "ac-vip": { x: 28, y: 126 },
                "ac-paygate": { x: 28, y: 224 }
            },
            boundaries: {
                "sb-shop": { x: 223, y: 48 }, // move keeps no w / h on an automatic boundary
                "sb-extra": { x: 537, y: 28 } // other automatic boundary pinned
            },
            useCases: {
                "uc-notify": { x: 193, y: 408 } // automatic unassigned use case pinned
            }
        });
        // members of a boundary are never pinned (they follow their boundary)
        expect(after.layout?.useCases?.["uc-browse"]).toBeUndefined();
        expect(after.layout?.useCases?.["uc-report"]).toBeUndefined();
        expect(useCaseLayoutConflicts(after)).toEqual([]);
        // other shapes stay exactly where they were on screen
        expect(bndRect(container, "sb-extra")).toEqual({ x: 537, y: 28, w: 220, h: 124 });
        expect(ucBoxOf(container, "uc-notify")).toEqual({ x: 193, y: 408, w: 112, h: 46 });
        expect(ucBoxOf(container, "uc-report")).toEqual({ x: 561, y: 82, w: 112, h: 46 });
        // the whole commit is ONE store update → rev + 1
        expect(updateSpy).toHaveBeenCalledTimes(1);
        await waitFor(() => {
            const saved = plugin.files["projects/prj-legacy.json"] as { rev: number; model: Model };
            expect(saved.rev).toBe(revBefore + 1);
            expect(saved.model.useCase?.layout).toEqual(after.layout);
        });
        await waitFor(() => expect(toastOf(container)).toBe("已移动「电商订单系统」边界（位置已保存、导出同步；「重置布局」可恢复自动布局）"));
    });

    it("dropping the boundary onto another boundary makes the dragged boundary yield whole-bounded context (manual member follows), toast carries the avoidance suffix", async () => {
        const { container, store, plugin } = await mountUc(twoBoundaryYieldModel());
        expect(bndRect(container, "b1")).toEqual({ x: 28, y: 28, w: 220, h: 124 });
        expect(bndRect(container, "b2")).toEqual({ x: 292, y: 28, w: 220, h: 124 });
        const updateSpy = vi.spyOn(store, "update");
        const revBefore = store.getState().file.rev;

        // drag 边界一 by (+260, 0) onto 边界二 (raw drop origin 288, 28)
        clock += 10000;
        await fireEvent.pointerDown(boundaryEl(container, "b1"), { button: 0, clientX: 60, clientY: 42 });
        await fireEvent.pointerMove(window, { clientX: 320, clientY: 42 });
        await waitFor(() => expect(bndRect(container, "b1")).toEqual({ x: 288, y: 28, w: 220, h: 124 }));
        await fireEvent.pointerUp(window, { clientX: 320, clientY: 42 });

        const after = store.getState().file.model.useCase!;
        // 边界二 is pinned at its start position (292,28); the dragged 边界一 yields whole-package to the
        // nearest free spot in boundary ring order: ring 17 (0,-136) → (288,-108); member 甲 translated by
        // the same delta (52+260, 82-136) = (312,-54).
        expect(after.layout).toEqual({
            boundaries: {
                b1: { x: 288, y: -108 },
                b2: { x: 292, y: 28 }
            },
            useCases: {
                u1: { x: 312, y: -54 }
            }
        });
        expect(useCaseLayoutConflicts(after)).toEqual([]);
        // the dragged boundary moved as a whole: its member keeps the in-boundary offset
        const layout = computeUseCaseLayout(after);
        expect(layout.shift).toEqual({ x: 0, y: 136 });
        expect(layout.boundaryBoxes["b1"]).toEqual({ x: 288, y: 28, w: 220, h: 124 });
        expect(layout.boundaryBoxes["b2"]).toEqual({ x: 292, y: 164, w: 220, h: 124 });
        expect(layout.ucBoxes["u1"]).toEqual({ x: 312, y: 82, w: 112, h: 46 });
        expect(layout.ucBoxes["u2"]).toEqual({ x: 316, y: 218, w: 112, h: 46 });
        expect(bndRect(container, "b1")).toEqual({ x: 288, y: 28, w: 220, h: 124 });
        expect(bndRect(container, "b2")).toEqual({ x: 292, y: 164, w: 220, h: 124 });
        expect(updateSpy).toHaveBeenCalledTimes(1);
        await waitFor(() => expect((plugin.files["projects/prj-legacy.json"] as { rev: number }).rev).toBe(revBefore + 1));
        await waitFor(() =>
            expect(toastOf(container)).toBe("已移动「边界一」边界（位置已保存、导出同步；「重置布局」可恢复自动布局；已自动避让重叠：边界一 移到最近空位）")
        );
    });

    it("dragging past the left / top page edge normalises the whole diagram on release and compensates the canvas scroll once", async () => {
        const { container, store } = await mountUc(overridesModel());
        const scroll = container.querySelector(".uml-canvas-scroll") as HTMLDivElement;
        scroll.scrollLeft = 50;
        scroll.scrollTop = 30;
        const updateSpy = vi.spyOn(store, "update");

        // start raw (420,60) → delta (-830,-70) → pending raw (-410,-10); the box (x -410..10) clears the
        // actor column (x 28..) by 18px, so no avoidance kicks in.
        clock += 10000;
        await fireEvent.pointerDown(boundaryEl(container, "sb-shop"), { button: 0, clientX: 450, clientY: 75 });
        await fireEvent.pointerMove(window, { clientX: 450 - 830, clientY: 75 - 70 });
        // live preview is already normalised: raw (-410,-10) + shift (438,38) → page (28,28)
        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 28, y: 28, w: 420, h: 480 }));
        expect(updateSpy).not.toHaveBeenCalled();
        await fireEvent.pointerUp(window, { clientX: 450 - 830, clientY: 75 - 70 });

        const after = store.getState().file.model.useCase!;
        expect(after.layout).toEqual({
            actors: {
                "ac-customer": { x: 28, y: 28 },
                "ac-vip": { x: 28, y: 126 },
                "ac-paygate": { x: 28, y: 224 },
                "ac-admin": { x: 28, y: 322 }
            },
            boundaries: { "sb-shop": { x: -410, y: -10, w: 420, h: 480 } },
            useCases: { "uc-manage": { x: -170, y: 350 } }
        });
        const layout = computeUseCaseLayout(after);
        expect(layout.shift).toEqual({ x: 438, y: 38 });
        expect(layout.boundaryBoxes["sb-shop"]).toEqual({ x: 28, y: 28, w: 420, h: 480 });
        expect(layout.ucBoxes["uc-manage"]).toEqual({ x: 268, y: 388, w: 112, h: 46 });
        expect(useCaseLayoutConflicts(after)).toEqual([]);
        expect(updateSpy).toHaveBeenCalledTimes(1);
        // scroll compensated once by (new shift − start shift) × zoom: 50 + 438, 30 + 38
        await waitFor(() => expect(scroll.scrollLeft).toBe(488));
        await waitFor(() => expect(scroll.scrollTop).toBe(68));
        await waitFor(() => expect(toastOf(container)).toBe("已移动「电商订单系统」边界（位置已保存、导出同步；「重置布局」可恢复自动布局）"));
    });

    it("en locale: the boundary move toast uses the English template and curly quotes", async () => {
        const { container, store } = await mountUc(overridesModel(), "en_US");
        clock += 10000;
        await fireEvent.pointerDown(boundaryEl(container, "sb-shop"), { button: 0, clientX: 450, clientY: 75 });
        await fireEvent.pointerMove(window, { clientX: 480, clientY: 95 });
        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 450, y: 80, w: 420, h: 480 }));
        await fireEvent.pointerUp(window, { clientX: 480, clientY: 95 });
        await waitFor(() =>
            expect(toastOf(container)).toBe("Moved boundary “电商订单系统” (position saved and exported; “Reset layout” restores the auto layout)")
        );
        const after = store.getState().file.model.useCase!;
        expect(after.layout?.boundaries?.["sb-shop"]).toEqual({ x: 450, y: 80, w: 420, h: 480 });
        expect(after.layout?.useCases?.["uc-manage"]).toEqual({ x: 690, y: 440 });
    });
});

// ---------------------------------------------------------------------------
// Boundary resize commit (AC-300 / AC-301)
// ---------------------------------------------------------------------------

describe("boundary resize commit — new {x, y, w, h} + pins + push avoidance in ONE store.update (v1.12 §21.3.5 / §21.6, AC-300 / AC-301)", () => {
    it("e handle: writes {x, y, w, h}, members stay put, actors are pinned; one update, rev +1, resize toast", async () => {
        const { container, store, plugin } = await mountUc(overridesModel());
        const revBefore = store.getState().file.rev;
        const updateSpy = vi.spyOn(store, "update");
        await selectBoundary(container, "sb-shop", 450, 75);
        expect(updateSpy).not.toHaveBeenCalled(); // a sub-threshold press is only a selection

        clock += 10000;
        await fireEvent.pointerDown(container.querySelector('[data-uc-bnd-handle="sb-shop|e"]') as Element, { button: 0, clientX: 840, clientY: 300 });
        await fireEvent.pointerMove(window, { clientX: 890, clientY: 300 }); // +50 → w 470
        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 420, y: 60, w: 470, h: 480 }));
        expect(updateSpy).not.toHaveBeenCalled();
        await fireEvent.pointerUp(window, { clientX: 890, clientY: 300 });

        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 420, y: 60, w: 470, h: 480 }));
        expect(ucBoxOf(container, "uc-browse")).toEqual({ x: 444, y: 114, w: 112, h: 46 });
        expect(ucBoxOf(container, "uc-manage")).toEqual({ x: 660, y: 420, w: 112, h: 46 });
        const after = store.getState().file.model.useCase!;
        expect(after.layout).toEqual({
            actors: {
                "ac-customer": { x: 28, y: 28 },
                "ac-vip": { x: 28, y: 126 },
                "ac-paygate": { x: 28, y: 224 },
                "ac-admin": { x: 28, y: 322 }
            },
            boundaries: { "sb-shop": { x: 420, y: 60, w: 470, h: 480 } },
            useCases: { "uc-manage": { x: 660, y: 420 } }
        });
        expect(useCaseLayoutConflicts(after)).toEqual([]);
        expect(updateSpy).toHaveBeenCalledTimes(1);
        await waitFor(() => expect((plugin.files["projects/prj-legacy.json"] as { rev: number }).rev).toBe(revBefore + 1));
        await waitFor(() => expect(toastOf(container)).toBe("已调整「电商订单系统」边界大小（470 × 480，导出同步）"));
    });

    it("w handle: the origin moves, manual members translate by the same delta and automatic members re-anchor", async () => {
        const { container, store } = await mountUc(overridesModel());
        const updateSpy = vi.spyOn(store, "update");
        await selectBoundary(container, "sb-shop", 450, 75);

        clock += 10000;
        await fireEvent.pointerDown(container.querySelector('[data-uc-bnd-handle="sb-shop|w"]') as Element, { button: 0, clientX: 420, clientY: 300 });
        await fireEvent.pointerMove(window, { clientX: 380, clientY: 300 }); // −40 → x 380, w 460
        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 380, y: 60, w: 460, h: 480 }));
        await fireEvent.pointerUp(window, { clientX: 380, clientY: 300 });

        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 380, y: 60, w: 460, h: 480 }));
        expect(ucBoxOf(container, "uc-browse")).toEqual({ x: 404, y: 114, w: 112, h: 46 });
        expect(ucBoxOf(container, "uc-manage")).toEqual({ x: 620, y: 420, w: 112, h: 46 });
        const after = store.getState().file.model.useCase!;
        expect(after.layout).toEqual({
            actors: {
                "ac-customer": { x: 28, y: 28 },
                "ac-vip": { x: 28, y: 126 },
                "ac-paygate": { x: 28, y: 224 },
                "ac-admin": { x: 28, y: 322 }
            },
            boundaries: { "sb-shop": { x: 380, y: 60, w: 460, h: 480 } },
            useCases: { "uc-manage": { x: 620, y: 420 } }
        });
        expect(useCaseLayoutConflicts(after)).toEqual([]);
        expect(updateSpy).toHaveBeenCalledTimes(1);
        await waitFor(() => expect(toastOf(container)).toBe("已调整「电商订单系统」边界大小（460 × 480，导出同步）"));
    });

    it("push mode: the active boundary keeps its new size; a pressed pinned automatic boundary yields whole-bounded context to the nearest free spot", async () => {
        const { container, store, plugin } = await mountUc(twoBoundaryModel());
        const revBefore = store.getState().file.rev;
        expect(bndRect(container, "b1")).toEqual({ x: 28, y: 28, w: 220, h: 124 });
        expect(bndRect(container, "b2")).toEqual({ x: 292, y: 28, w: 220, h: 124 });
        const updateSpy = vi.spyOn(store, "update");
        await selectBoundary(container, "b1", 60, 42);

        // e +300 → 边界一 grows to 520 wide (box 28..548) and presses 边界二 (292..512)
        clock += 10000;
        await fireEvent.pointerDown(container.querySelector('[data-uc-bnd-handle="b1|e"]') as Element, { button: 0, clientX: 248, clientY: 90 });
        await fireEvent.pointerMove(window, { clientX: 548, clientY: 90 });
        await waitFor(() => expect(bndRect(container, "b1")).toEqual({ x: 28, y: 28, w: 520, h: 124 }));
        await fireEvent.pointerUp(window, { clientX: 548, clientY: 90 });

        const after = store.getState().file.model.useCase!;
        // 边界二 is pinned at (292,28) and, pressed by the active boundary, yields whole-package in boundary
        // ring order: ring 17 (0,-136) → (292,-108); its member 乙 follows the origin automatically.
        expect(after.layout).toEqual({
            boundaries: {
                b1: { x: 28, y: 28, w: 520, h: 124 },
                b2: { x: 292, y: -108 }
            }
        });
        expect(useCaseLayoutConflicts(after)).toEqual([]);
        const layout = computeUseCaseLayout(after);
        expect(layout.shift).toEqual({ x: 0, y: 136 });
        expect(layout.boundaryBoxes["b1"]).toEqual({ x: 28, y: 164, w: 520, h: 124 });
        expect(layout.boundaryBoxes["b2"]).toEqual({ x: 292, y: 28, w: 220, h: 124 });
        expect(layout.ucBoxes["u2"]).toEqual({ x: 316, y: 82, w: 112, h: 46 });
        expect(bndRect(container, "b1")).toEqual({ x: 28, y: 164, w: 520, h: 124 });
        expect(bndRect(container, "b2")).toEqual({ x: 292, y: 28, w: 220, h: 124 });
        expect(updateSpy).toHaveBeenCalledTimes(1);
        await waitFor(() => expect((plugin.files["projects/prj-legacy.json"] as { rev: number }).rev).toBe(revBefore + 1));
        await waitFor(() =>
            expect(toastOf(container)).toBe("已调整「边界一」边界大小（520 × 124，导出同步；已自动避让重叠：边界二 移到最近空位）")
        );
    });

    it("push mode: pressed actors / unassigned use cases yield to the nearest free spot while the active boundary keeps its new size", async () => {
        const { container, store } = await mountUc(pushShapesModel());
        // start layout: actor 角色甲 (28,28,46,64), 边界一 (178,28,220,124) with member 甲 at (202,82), unassigned 丙 at (178,192,112,46)
        expect(bndRect(container, "b1")).toEqual({ x: 178, y: 28, w: 220, h: 124 });
        expect(ucBoxOf(container, "u3")).toEqual({ x: 178, y: 192, w: 112, h: 46 });
        const updateSpy = vi.spyOn(store, "update");
        await selectBoundary(container, "b1", 200, 42);

        // s +100 → 边界一 grows to 224 high (box 178..398 × 28..252) and presses 丙 (178..290 × 192..238)
        clock += 10000;
        await fireEvent.pointerDown(container.querySelector('[data-uc-bnd-handle="b1|s"]') as Element, { button: 0, clientX: 288, clientY: 152 });
        await fireEvent.pointerMove(window, { clientX: 288, clientY: 252 });
        await waitFor(() => expect(bndRect(container, "b1")).toEqual({ x: 178, y: 28, w: 220, h: 224 }));
        await fireEvent.pointerUp(window, { clientX: 288, clientY: 252 });

        const after = store.getState().file.model.useCase!;
        // 角色甲 (auto actor) and 丙 (auto unassigned use case) are pinned at their start positions; 丙 is
        // pressed → nearest free spot: ring 9 first candidate (dy +72, dx −72) → (106, 264).
        // The member 甲 is not pinned (it follows its boundary, where it stays put).
        expect(after.layout).toEqual({
            actors: { a1: { x: 28, y: 28 } },
            boundaries: { b1: { x: 178, y: 28, w: 220, h: 224 } },
            useCases: { u3: { x: 106, y: 264 } }
        });
        expect(useCaseLayoutConflicts(after)).toEqual([]);
        expect(bndRect(container, "b1")).toEqual({ x: 178, y: 28, w: 220, h: 224 });
        expect(ucBoxOf(container, "u1")).toEqual({ x: 202, y: 82, w: 112, h: 46 });
        expect(ucBoxOf(container, "u3")).toEqual({ x: 106, y: 264, w: 112, h: 46 });
        expect(updateSpy).toHaveBeenCalledTimes(1);
        await waitFor(() =>
            expect(toastOf(container)).toBe("已调整「边界一」边界大小（220 × 224，导出同步；已自动避让重叠：丙 移到最近空位）")
        );
    });
});

// ---------------------------------------------------------------------------
// Cancel / sub-threshold never write the store (AC-299)
// ---------------------------------------------------------------------------

describe("boundary drag / resize cancel leaves the store byte-identical (v1.12 §21.3.4 / §21.3.5, AC-299)", () => {
    it("sub-threshold press, Esc and pointercancel never call store.update; the layout (incl. pins) is untouched and no toast appears", async () => {
        const { container, store } = await mountUc(overridesModel());
        const before = structuredClone(store.getState().file.model);
        const updateSpy = vi.spyOn(store, "update");

        // sub-threshold press on the boundary: select only
        await selectBoundary(container, "sb-shop", 450, 75);
        expect(updateSpy).not.toHaveBeenCalled();
        expect(toastOf(container)).toBe("");

        // boundary drag cancelled with Esc
        clock += 10000;
        await fireEvent.pointerDown(boundaryEl(container, "sb-shop"), { button: 0, clientX: 450, clientY: 75 });
        await fireEvent.pointerMove(window, { clientX: 480, clientY: 95 });
        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 450, y: 80, w: 420, h: 480 }));
        await fireEvent.keyDown(window, { key: "Escape" });
        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 420, y: 60, w: 420, h: 480 }));
        expect(updateSpy).not.toHaveBeenCalled();
        expect(store.getState().file.model).toEqual(before);
        expect(toastOf(container)).toBe("");

        // resize cancelled with pointercancel
        clock += 10000;
        await fireEvent.pointerDown(container.querySelector('[data-uc-bnd-handle="sb-shop|e"]') as Element, { button: 0, clientX: 840, clientY: 300 });
        await fireEvent.pointerMove(window, { clientX: 890, clientY: 300 });
        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 420, y: 60, w: 470, h: 480 }));
        await fireEvent.pointerCancel(window);
        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 420, y: 60, w: 420, h: 480 }));
        expect(updateSpy).not.toHaveBeenCalled();
        expect(store.getState().file.model).toEqual(before);

        // resize cancelled with Esc
        clock += 10000;
        await fireEvent.pointerDown(container.querySelector('[data-uc-bnd-handle="sb-shop|w"]') as Element, { button: 0, clientX: 420, clientY: 300 });
        await fireEvent.pointerMove(window, { clientX: 380, clientY: 300 });
        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 380, y: 60, w: 460, h: 480 }));
        await fireEvent.keyDown(window, { key: "Escape" });
        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 420, y: 60, w: 420, h: 480 }));
        expect(updateSpy).not.toHaveBeenCalled();
        expect(store.getState().file.model).toEqual(before);
        expect(toastOf(container)).toBe("");
    });
});

// ---------------------------------------------------------------------------
// Reset layout / delete boundary (AC-305 / AC-306)
// ---------------------------------------------------------------------------

describe("reset layout & delete boundary (v1.12 §21.7, AC-305 / AC-306)", () => {
    it("reset layout: a boundary-only override enables the button; the confirmation names boundary position / size; confirming clears the whole use case layout only", async () => {
        const model = createEmptyModel("仅边界覆盖");
        model.useCase = createUseCaseSample();
        model.useCase.layout = { boundaries: { "sb-shop": { x: 420, y: 60 } } };
        const { container, store } = await mountUc(model);
        const resetBtn = () => container.querySelector("#uml-reset-layout") as HTMLButtonElement;
        expect(resetBtn().disabled).toBe(false);

        await fireEvent.click(resetBtn());
        await waitFor(() => expect(byTestId(container, "confirm-dialog")).not.toBeNull());
        const dialogText = byTestId(container, "confirm-dialog").textContent ?? "";
        expect(dialogText).toContain(
            "重置布局：将清除用例图中所有手动调整的参与者 / 用例位置、边界位置 / 大小，恢复自动布局。参与者、用例、系统边界与关系等模型内容不受影响。确定重置？"
        );
        await fireEvent.click(byTestId(container, "confirm-ok"));
        await waitFor(() => expect(store.getState().file.model.useCase!.layout).toBeUndefined());
        await waitFor(() => expect(toastOf(container)).toBe("已重置为自动布局"));
        expect(resetBtn().disabled).toBe(true);
        expect(useCaseLayoutConflicts(store.getState().file.model.useCase!)).toEqual([]);
        expect(bndRect(container, "sb-shop")).toEqual({ x: 193, y: 28, w: 300, h: 340 });
        // model content is untouched
        const after = store.getState().file.model.useCase!;
        expect(after.boundaries).toHaveLength(1);
        expect(after.useCases).toHaveLength(8);
        expect(after.actors).toHaveLength(4);
    });

    it("reset layout after a boundary drag + pins clears the pins and boundary overrides as well", async () => {
        const { container, store } = await mountUc(pinnedModel());
        clock += 10000;
        await fireEvent.pointerDown(boundaryEl(container, "sb-shop"), { button: 0, clientX: 300, clientY: 42 });
        await fireEvent.pointerMove(window, { clientX: 330, clientY: 62 });
        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 223, y: 48, w: 300, h: 340 }));
        await fireEvent.pointerUp(window, { clientX: 330, clientY: 62 });
        const dragged = store.getState().file.model.useCase!;
        expect(dragged.layout?.boundaries?.["sb-shop"]).toEqual({ x: 223, y: 48 });
        expect(dragged.layout?.actors?.["ac-customer"]).toEqual({ x: 28, y: 28 });

        await fireEvent.click(container.querySelector("#uml-reset-layout") as HTMLButtonElement);
        await waitFor(() => expect(byTestId(container, "confirm-dialog")).not.toBeNull());
        await fireEvent.click(byTestId(container, "confirm-ok"));
        await waitFor(() => expect(store.getState().file.model.useCase!.layout).toBeUndefined());
        expect(useCaseLayoutConflicts(store.getState().file.model.useCase!)).toEqual([]);
        // back to the automatic layout: 电商订单系统 at its auto spot, the extra boundary streams after it again
        expect(bndRect(container, "sb-shop")).toEqual({ x: 193, y: 28, w: 300, h: 340 });
        expect(bndRect(container, "sb-extra")).toEqual({ x: 537, y: 28, w: 220, h: 124 });
    });

    it("deleting a boundary keeps its use cases (now unassigned) and clears its boundary override; manual member overrides stay; 0 conflicts", async () => {
        const { container, store, plugin } = await mountUc(overridesModel());
        const revBefore = store.getState().file.rev;
        const updateSpy = vi.spyOn(store, "update");
        await fireEvent.click(container.querySelector('[data-uc-sel="boundary:sb-shop"]') as HTMLElement);
        await waitFor(() => expect(byTestId(container, "form-title").textContent).toBe("电商订单系统"));

        await fireEvent.click(container.querySelector('[data-act="uc-del-boundary"]') as HTMLElement);
        await waitFor(() => expect(byTestId(container, "confirm-dialog")).not.toBeNull());
        const dialogText = byTestId(container, "confirm-dialog").textContent ?? "";
        expect(dialogText).toContain("删除系统边界「电商订单系统」？");
        expect(dialogText).toContain("边界内的 8 个用例不会删除，将变为未归属。");
        await fireEvent.click(byTestId(container, "confirm-ok"));

        await waitFor(() => expect(store.getState().file.model.useCase!.boundaries).toHaveLength(0));
        const after = store.getState().file.model.useCase!;
        expect(after.useCases).toHaveLength(8);
        expect(after.useCases.every((u) => u.boundaryId === null)).toBe(true);
        expect(after.layout?.boundaries).toBeUndefined();
        expect(after.layout?.useCases?.["uc-manage"]).toEqual({ x: 660, y: 420 });
        expect(useCaseLayoutConflicts(after)).toEqual([]);
        expect(updateSpy).toHaveBeenCalledTimes(1);
        await waitFor(() => expect((plugin.files["projects/prj-legacy.json"] as { rev: number }).rev).toBe(revBefore + 1));
        await waitFor(() => expect(toastOf(container)).toBe("已删除系统边界"));
    });

    it("deleting a boundary whose override was the only layout entry removes the layout key entirely", async () => {
        const model = createEmptyModel("仅边界覆盖");
        model.useCase = createUseCaseSample();
        model.useCase.layout = { boundaries: { "sb-shop": { x: 420, y: 60 } } };
        const { container, store } = await mountUc(model);
        await fireEvent.click(container.querySelector('[data-uc-sel="boundary:sb-shop"]') as HTMLElement);
        await waitFor(() => expect(byTestId(container, "form-title").textContent).toBe("电商订单系统"));
        await fireEvent.click(container.querySelector('[data-act="uc-del-boundary"]') as HTMLElement);
        await waitFor(() => expect(byTestId(container, "confirm-dialog")).not.toBeNull());
        await fireEvent.click(byTestId(container, "confirm-ok"));
        await waitFor(() => expect(store.getState().file.model.useCase!.boundaries).toHaveLength(0));
        expect(store.getState().file.model.useCase!.layout).toBeUndefined();
        expect(useCaseLayoutConflicts(store.getState().file.model.useCase!)).toEqual([]);
    });
});

// ---------------------------------------------------------------------------
// Regression checks: B1 boundary creation (no nesting) + B3 natural-size growth (AC-294 / AC-296)
// ---------------------------------------------------------------------------

describe("regression — boundary creation & auto-fit growth (v1.12 §21.3.1 / §21.3.3, AC-294 / AC-296)", () => {
    it("＋ 边界 creates a new empty boundary after the existing ones (flat list, no nesting), selects it and toasts 已新建系统边界", async () => {
        const { container, store } = await mountUc(createSampleProjectModel());
        await fireEvent.click(byTestId(container, "add-boundary") as HTMLElement);
        await waitFor(() => expect(store.getState().file.model.useCase!.boundaries).toHaveLength(2));
        const after = store.getState().file.model.useCase!;
        // boundaries are a flat list: every entry carries only { id, name } — no nested / parent boundary field
        for (const boundary of after.boundaries) {
            expect(Object.keys(boundary).sort()).toEqual(["id", "name"]);
        }
        expect(after.boundaries[1].name).toBe("新系统边界");
        expect(toastOf(container)).toBe("已新建系统边界");
        // lands right of 电商订单系统 (193..493) at x 537, not inside it — empty boundary 220×84 (title-aware width)
        expect(bndRect(container, after.boundaries[1].id)).toEqual({ x: 537, y: 28, w: 220, h: 84 });
        expect(useCaseLayoutConflicts(after)).toEqual([]);
    });

    it("B3: a manual boundary whose member grows (rename) expands automatically beyond its manual w / h and keeps the manual size stored", async () => {
        const { container, store } = await mountUc(overridesModel());
        expect(bndRect(container, "sb-shop")).toEqual({ x: 420, y: 60, w: 420, h: 480 });
        // select 浏览商品 in the tree and give it a long name → its ellipse box widens
        await fireEvent.click(container.querySelector('.uml-tree [data-uc-sel="usecase:uc-browse"]') as HTMLElement);
        await waitFor(() => expect(byTestId(container, "form-title").textContent).toBe("浏览商品"));
        const input = container.querySelector('#uml-form input[data-bind="uc.name"]') as HTMLInputElement;
        const longName = "浏览并筛选全部商品与分类目录清单";
        await fireEvent.input(input, { target: { value: longName } });
        await waitFor(() => expect(store.getState().file.model.useCase!.useCases[0].name).toBe(longName));

        const after = store.getState().file.model.useCase!;
        const natural = ucBoundaryNaturalSize(after, computeUseCaseLayout(after), "sb-shop");
        expect(natural.w).toBeGreaterThan(420);
        // the effective frame grows to the natural width while the origin stays; manual w / h stay stored
        await waitFor(() => expect(bndRect(container, "sb-shop").w).toBe(natural.w));
        expect(bndRect(container, "sb-shop").x).toBe(420);
        expect(bndRect(container, "sb-shop").h).toBe(480);
        expect(after.layout?.boundaries?.["sb-shop"]).toEqual({ x: 420, y: 60, w: 420, h: 480 });
        expect(useCaseLayoutConflicts(after)).toEqual([]);
    });
});

// ---------------------------------------------------------------------------
// Help dialog v0.8.0 copy (AC-309)
// ---------------------------------------------------------------------------

describe("help dialog v0.8.0 entries & revised v0.7.0 note (v1.12 §21.9, AC-309)", () => {
    const v08Keys = ["helpV08_1", "helpV08_2", "helpV08_3", "helpV08_4", "helpV08_5", "helpV08_6"];

    it("zh-CN: v0.8.0 heading + six entries (＋ handles, boundary drag / resize, avoidance / reset / delete, compatibility), after v0.7.0; helpV07_3 gains the v0.8.0 parenthetical; helpFoot6 cites v1.12 §21 / Demo v15", async () => {
        const { container } = await mountUc(createSampleProjectModel(), "zh_CN");
        await fireEvent.click(container.querySelector("#uml-btn-help") as HTMLElement);
        const text = byTestId(container, "help-dialog").textContent ?? "";
        expect(text).toContain("v0.8.0 用例图「＋」处理与边界拖动 / 改大小");
        for (const key of v08Keys) {
            expect(text, key).toContain(zhMessages[key]);
        }
        expect(text).toContain("＋ 处理 · 显隐与尺寸");
        expect(text).toContain("＋ 处理 · 拖线建关系");
        expect(text).toContain("边界拖动：");
        expect(text).toContain("边界改大小：");
        expect(text).toContain("避让 / 重置布局 / 删除边界 / 导出：");
        expect(text).toContain("兼容提示：边界手动位置 / 大小仅 0.8.0 及以上识别；0.7.0 打开含边界手动位置 / 大小的工程可正常打开（边界回自动定界，其余保留），在 0.7.0 编辑并保存会丢弃边界手动位置 / 大小（其余保留），请升级后再编辑。");
        // old v0.7.0 entry now carries the v0.8.0 parenthetical (same screen, no contradiction)
        expect(text).toContain("系统边界（矩形 swimlane，随内含用例自动定界；v0.8.0 起可单独拖动 / 改大小，见上方 v0.8.0 条目）；");
        expect(text).not.toContain("不单独拖动 / 改大小）；4 种关系");
        // footer line
        expect(text).toContain("0.8.0 新增口径：规格 v1.12 正式版 §21（用例图「＋」处理与「边界处理」），行为参照 Demo v15。");
        expect(text.indexOf(zhMessages.helpH5V08)).toBeGreaterThan(text.indexOf(zhMessages.helpH5V07));
        expect(text.indexOf(zhMessages.helpFoot6)).toBeGreaterThan(text.indexOf(zhMessages.helpH5V08));
    });

    it("en-US: v0.8.0 heading + six English entries aligned with zh (no CJK), revised helpV07_3 parenthetical and helpFoot6", async () => {
        const { container } = await mountUc(createSampleProjectModel(), "en_US");
        await fireEvent.click(container.querySelector("#uml-btn-help") as HTMLElement);
        const text = byTestId(container, "help-dialog").textContent ?? "";
        expect(text).toContain("v0.8.0 use case ＋ handles and boundary dragging / resizing");
        for (const key of v08Keys) {
            expect(text, key).toContain(enMessages[key]);
            expect(/[㐀-鿿]/.test(enMessages[key]), key).toBe(false);
        }
        expect(text).toContain("system boundaries (swimlane frames that size themselves from their member use cases; since v0.8.0 they can be dragged / resized on their own — see the v0.8.0 notes above);");
        expect(text).not.toContain("not draggable / resizable on their own);");
        expect(text).toContain("New in 0.8.0: spec v1.12 (final) §21 (use case ＋ handles and boundary handling); behaviour reference Demo v15.");
        expect(text).toContain("Compatibility: manual boundary position / size is recognised by 0.8.0 and later only");
        expect(text.indexOf(enMessages.helpH5V08)).toBeGreaterThan(text.indexOf(enMessages.helpH5V07));
    });
});
