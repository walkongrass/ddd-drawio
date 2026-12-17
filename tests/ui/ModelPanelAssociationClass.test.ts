import { fireEvent, waitFor } from "@testing-library/svelte";
import { describe, expect, it } from "vitest";
import { createSampleModel } from "@/model/uml/sample";
import type { ClassRelation, Model } from "@/model/uml/types";
import { byTestId, mountPanel, svgTexts } from "./helpers";

const sample = createSampleModel;

async function openRelation(container: HTMLElement, relationId: string): Promise<void> {
    const edge = container.querySelector(`.uml-diagram [data-edge="${relationId}"]`);
    expect(edge, `edge ${relationId}`).not.toBeNull();
    await fireEvent.pointerDown(edge as Element, { button: 0 });
}

function relationOf(store: { getState(): { file: { model: Model } } }, id: string): ClassRelation | undefined {
    return store.getState().file.model.relations.find((relation) => relation.id === id);
}

describe("RelationForm — association class section (§10.8 / AC-76)", () => {
    it("lists every node except the endpoints plus (none), and a new-association-class button", async () => {
        const { container } = await mountPanel({ model: sample() });
        await openRelation(container, "e-order-pay");
        const select = container.querySelector('select[data-bind-change="edge.associationClassId"]') as HTMLSelectElement;
        expect(select).not.toBeNull();
        expect(Array.from(select.options).map((o) => o.value)).toEqual(["", "n-order-item", "n-product", "n-card", "n-alipay"]);
        expect(Array.from(select.options).map((o) => o.textContent)).toEqual([
            "（无）",
            "类 · 订单行 OrderItem",
            "类 · 商品 Product",
            "类 · 银行卡支付 CardPayment",
            "类 · 支付宝支付 AlipayPayment"
        ]);
        expect(select.value).toBe("");
        const button = container.querySelector('[data-act="edge-add-assoc"]') as HTMLButtonElement;
        expect(button.textContent).toBe("＋ 新建关联类");
        // Label + hint copy.
        const labelText = container.querySelector('select[data-bind-change="edge.associationClassId"]')?.closest("label")?.textContent ?? "";
        expect(labelText).toContain("关联类");
        expect(labelText).toContain("连线中段用虚线连到第三个类 / 接口");
    });

    it("attaches / replaces / clears an existing node and renders the dashed line inside the relation group", async () => {
        const { container, store } = await mountPanel({ model: sample() });
        await openRelation(container, "e-order-pay");
        const select = () => container.querySelector('select[data-bind-change="edge.associationClassId"]') as HTMLSelectElement;
        const group = () => container.querySelector('.uml-diagram [data-edge="e-order-pay"]') as Element;

        expect(group().querySelector(".uml-assoc-line")).toBeNull();
        await fireEvent.change(select(), { target: { value: "n-product" } });
        expect(relationOf(store, "e-order-pay")?.associationClassId).toBe("n-product");
        const line = group().querySelector(".uml-assoc-line") as SVGLineElement;
        expect(line).not.toBeNull();
        expect(line.getAttribute("stroke")).toBe("#475569");
        expect(line.getAttribute("stroke-width")).toBe("1.5");
        expect(line.getAttribute("stroke-dasharray")).toBe("6 4");
        // 12px transparent hit area inside the same relation group.
        const halo = group().querySelector(".uml-assoc-halo") as SVGLineElement;
        expect(halo).not.toBeNull();
        expect(halo.getAttribute("stroke")).toBe("transparent");
        expect(halo.getAttribute("stroke-width")).toBe("12");
        expect(halo.getAttribute("pointer-events")).toBe("stroke");

        // The dashed line's 12px hit area selects the owning relation when another edge is selected.
        await fireEvent.pointerDown(container.querySelector('.uml-diagram [data-edge="e-order-items"]') as Element, { button: 0 });
        expect(byTestId(container, "form-title").textContent).toBe("订单 Order ◇── 订单行 OrderItem");
        await fireEvent.pointerDown(halo, { button: 0 });
        expect(byTestId(container, "form-title").textContent).toBe("订单 Order ──▷ 支付渠道 PaymentChannel");

        // Replace with another node.
        await fireEvent.change(select(), { target: { value: "n-card" } });
        expect(relationOf(store, "e-order-pay")?.associationClassId).toBe("n-card");

        // Clear via (none).
        await fireEvent.change(select(), { target: { value: "" } });
        const cleared = relationOf(store, "e-order-pay");
        expect(cleared?.associationClassId ?? null).toBeNull();
        expect("associationClassId" in (cleared as object)).toBe(false);
        expect(group().querySelector(".uml-assoc-line")).toBeNull();
    });

    it("detaches the node from its previous relation when attached to another one (one relation per node)", async () => {
        const { container, store } = await mountPanel({ model: sample() });
        await openRelation(container, "e-order-pay");
        await fireEvent.change(container.querySelector('select[data-bind-change="edge.associationClassId"]') as HTMLSelectElement, {
            target: { value: "n-product" }
        });
        expect(relationOf(store, "e-order-pay")?.associationClassId).toBe("n-product");

        await openRelation(container, "e-order-items");
        await fireEvent.change(container.querySelector('select[data-bind-change="edge.associationClassId"]') as HTMLSelectElement, {
            target: { value: "n-product" }
        });
        expect(relationOf(store, "e-order-items")?.associationClassId).toBe("n-product");
        const old = relationOf(store, "e-order-pay");
        expect(old?.associationClassId ?? null).toBeNull();
        expect("associationClassId" in (old as object)).toBe(false);
    });

    it("clears the association class when an endpoint change makes it an endpoint", async () => {
        const { container, store } = await mountPanel({ model: sample() });
        await openRelation(container, "e-order-pay");
        await fireEvent.change(container.querySelector('select[data-bind-change="edge.associationClassId"]') as HTMLSelectElement, {
            target: { value: "n-product" }
        });
        expect(relationOf(store, "e-order-pay")?.associationClassId).toBe("n-product");
        await fireEvent.change(container.querySelector('select[data-bind-change="edge.to"]') as HTMLSelectElement, { target: { value: "n-product" } });
        expect(relationOf(store, "e-order-pay")?.toId).toBe("n-product");
        const relation = relationOf(store, "e-order-pay");
        expect(relation?.associationClassId ?? null).toBeNull();
        expect("associationClassId" in (relation as object)).toBe(false);
        const select = container.querySelector('select[data-bind-change="edge.associationClassId"]') as HTMLSelectElement;
        expect(select.value).toBe("");
        expect(container.querySelector('.uml-diagram [data-edge="e-order-pay"] .uml-assoc-line')).toBeNull();
    });

    it("creates a new unassigned class named 关联类, attaches it, selects it and focuses its name input", async () => {
        const { container, store } = await mountPanel({ model: sample() });
        await openRelation(container, "e-order-pay");
        const before = store.getState().file.model.classifiers.length;
        await fireEvent.click(container.querySelector('[data-act="edge-add-assoc"]') as HTMLElement);

        const model = store.getState().file.model;
        expect(model.classifiers.length).toBe(before + 1);
        const created = model.classifiers[model.classifiers.length - 1];
        expect(created).toMatchObject({ kind: "class", packageId: null, name: "关联类" });
        expect(relationOf(store, "e-order-pay")?.associationClassId).toBe(created.id);
        expect(byTestId(container, "toast").textContent).toBe("已新建关联类「关联类」并挂到当前关系（自动落在关系线中点下方）");

        // The new node is selected and its name input is focused for immediate renaming.
        expect(byTestId(container, "form-title").textContent).toBe("关联类");
        const nameInput = container.querySelector('input[data-bind="node.name"]') as HTMLInputElement;
        expect(nameInput).not.toBeNull();
        await waitFor(() => expect(document.activeElement).toBe(nameInput));

        // The dashed line is rendered in the relation group and the new node is anchored below the relation midpoint.
        const line = container.querySelector('.uml-diagram [data-edge="e-order-pay"] .uml-assoc-line');
        expect(line).not.toBeNull();
        expect(svgTexts(container).filter((text) => text === "关联类").length).toBeGreaterThan(0);
    });

    it("shows the English copy and default name in the English UI", async () => {
        const { container, store } = await mountPanel({ model: sample(), lang: "en_US" });
        await openRelation(container, "e-order-pay");
        const select = container.querySelector('select[data-bind-change="edge.associationClassId"]') as HTMLSelectElement;
        expect(select.options[0].textContent).toBe("(none)");
        expect(select.options[1].textContent).toBe("Class · 订单行 OrderItem");
        const button = container.querySelector('[data-act="edge-add-assoc"]') as HTMLButtonElement;
        expect(button.textContent).toBe("+ New association class");
        const labelText = select.closest("label")?.textContent ?? "";
        expect(labelText).toContain("Association class");
        await fireEvent.click(button);
        const model = store.getState().file.model;
        const created = model.classifiers[model.classifiers.length - 1];
        expect(created.name).toBe("AssociationClass");
        expect(relationOf(store, "e-order-pay")?.associationClassId).toBe(created.id);
        expect(byTestId(container, "toast").textContent).toBe(
            "Created association class “AssociationClass” and attached it to this relation (placed below the relation midpoint)"
        );
    });

    it("keeps a relation with an association class clean after the association class node is deleted", async () => {
        const { container, store } = await mountPanel({ model: sample() });
        await openRelation(container, "e-order-pay");
        await fireEvent.click(container.querySelector('[data-act="edge-add-assoc"]') as HTMLElement);
        const createdId = relationOf(store, "e-order-pay")?.associationClassId as string;
        // Delete the new node through the classifier form.
        await fireEvent.click(container.querySelector('[data-act="del-node"]') as HTMLElement);
        await fireEvent.click(byTestId(container, "confirm-ok"));
        expect(store.getState().file.model.classifiers.some((item) => item.id === createdId)).toBe(false);
        const relation = relationOf(store, "e-order-pay");
        expect(relation).toBeTruthy();
        expect(relation?.associationClassId ?? null).toBeNull();
        expect(container.querySelector('.uml-diagram [data-edge="e-order-pay"] .uml-assoc-line')).toBeNull();
    });
});

describe("DIRECTED_ASSOCIATION in the preview and relation form (§10.5 / AC-69 / AC-70)", () => {
    it("shows the 7th kind with its label / description and renders a solid line with an open arrow", async () => {
        const { container, store } = await mountPanel({ model: sample() });
        await openRelation(container, "e-item-product");
        const kindSelect = container.querySelector('select[data-bind-change="edge.kind"]') as HTMLSelectElement;
        const option = Array.from(kindSelect.options).find((o) => o.value === "DIRECTED_ASSOCIATION");
        expect(option?.textContent).toBe("有向关联 — 实线 + 箭头");
        await fireEvent.change(kindSelect, { target: { value: "DIRECTED_ASSOCIATION" } });
        expect(relationOf(store, "e-item-product")?.kind).toBe("DIRECTED_ASSOCIATION");
        expect(byTestId(container, "form-title").textContent).toBe("订单行 OrderItem ──▷ 商品 Product");
        expect(byTestId(container, "rel-desc").textContent).toBe("源 → 目标：实线，指向目标一端为开放箭头；可填标签与两端多重度。类/接口之间均可。");

        const group = container.querySelector('.uml-diagram [data-edge="e-item-product"]') as Element;
        const line = group.querySelector(".uml-edge-line") as SVGPathElement;
        expect(line.getAttribute("stroke-dasharray")).toBeNull();
        const paths = Array.from(group.querySelectorAll("path"));
        // halo + edge line + open-arrow marker (M … L … L).
        expect(paths.length).toBe(3);
        const arrowD = paths[2].getAttribute("d") ?? "";
        expect(arrowD.startsWith("M ")).toBe(true);
        expect((arrowD.match(/L /g) ?? []).length).toBe(2);
        expect(paths[2].getAttribute("fill")).toBe("none");
    });

    it("keeps dependency dashed while the directed association stays solid", async () => {
        const { container, store } = await mountPanel({ model: sample() });
        await openRelation(container, "e-order-pay");
        expect(relationOf(store, "e-order-pay")?.kind).toBe("DEPENDENCY");
        const line = container.querySelector('.uml-diagram [data-edge="e-order-pay"] .uml-edge-line') as SVGPathElement;
        expect(line.getAttribute("stroke-dasharray")).toBe("6 4");
        // Switching the same relation to the directed association removes the dash.
        const kindSelect = container.querySelector('select[data-bind-change="edge.kind"]') as HTMLSelectElement;
        await fireEvent.change(kindSelect, { target: { value: "DIRECTED_ASSOCIATION" } });
        expect(line.getAttribute("stroke-dasharray")).toBeNull();
    });
});
